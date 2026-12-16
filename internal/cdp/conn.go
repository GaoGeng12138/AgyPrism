package cdp

import (
	"bytes"
	"context"
	"encoding/json"
	"sync"
	"time"
)

type rpcRequest struct {
	ID     int    `json:"id"`
	Method string `json:"method"`
	Params any    `json:"params"`
}

type Message struct {
	ID     int             `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Params json.RawMessage `json:"params,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

func (m *Message) EvalValue() any {
	if m == nil || len(m.Result) == 0 {
		return nil
	}
	var r struct {
		Result struct {
			Value any `json:"value"`
		} `json:"result"`
	}
	if json.Unmarshal(m.Result, &r) != nil {
		return nil
	}
	return r.Result.Value
}

func (m *Message) ExceptionText() (string, bool) {
	if m == nil || len(m.Result) == 0 {
		return "", false
	}
	var r struct {
		ExceptionDetails *struct {
			Text      string `json:"text"`
			Exception *struct {
				Description string `json:"description"`
			} `json:"exception"`
		} `json:"exceptionDetails"`
	}
	if json.Unmarshal(m.Result, &r) != nil || r.ExceptionDetails == nil {
		return "", false
	}
	if r.ExceptionDetails.Exception != nil && r.ExceptionDetails.Exception.Description != "" {
		return r.ExceptionDetails.Exception.Description, true
	}
	return r.ExceptionDetails.Text, true
}

type Conn struct {
	ws          *wsConn
	ctx         context.Context
	cancel      context.CancelFunc
	mu          sync.Mutex
	nextID      int
	pending     map[int]chan *Message
	events      chan *Message
	done        chan struct{}
	eventFilter func(method string) bool
}

var rpcEncodeBufPool = sync.Pool{
	New: func() any {
		return bytes.NewBuffer(make([]byte, 0, 4096))
	},
}

const SendTimeout = 2500 * time.Millisecond

func Dial(ctx context.Context, wsURL string) (*Conn, error) {
	return DialWithFilter(ctx, wsURL, nil)
}

func DialWithFilter(ctx context.Context, wsURL string, filter func(method string) bool) (*Conn, error) {
	ws, err := wsDial(ctx, wsURL)
	if err != nil {
		return nil, err
	}
	cctx, cancel := context.WithCancel(context.Background())
	c := &Conn{
		ws:          ws,
		ctx:         cctx,
		cancel:      cancel,
		nextID:      1,
		pending:     map[int]chan *Message{},
		events:      make(chan *Message, 512),
		done:        make(chan struct{}),
		eventFilter: filter,
	}
	go c.readLoop()
	return c, nil
}

var cdpMethodPrefix = []byte(`{"method":"`)

func (c *Conn) readLoop() {
	defer func() {
		c.mu.Lock()
		for id, ch := range c.pending {
			close(ch)
			delete(c.pending, id)
		}
		c.mu.Unlock()
		close(c.events)
		close(c.done)
		c.cancel()
	}()
	for {
		data, err := c.ws.Read()
		if err != nil {
			return
		}
		// Fast-path drop of unhandled Chromium events before allocating/decoding large Params payloads.
		if c.eventFilter != nil && bytes.HasPrefix(data, cdpMethodPrefix) {
			if end := bytes.IndexByte(data[len(cdpMethodPrefix):], '"'); end > 0 {
				method := string(data[len(cdpMethodPrefix) : len(cdpMethodPrefix)+end])
				if !c.eventFilter(method) {
					continue
				}
			}
		}
		var msg Message
		if json.Unmarshal(data, &msg) != nil {
			continue
		}
		if msg.ID != 0 {
			c.mu.Lock()
			ch, ok := c.pending[msg.ID]
			if ok {
				delete(c.pending, msg.ID)
			}
			c.mu.Unlock()
			if ok {
				ch <- &msg
			}
			continue
		}
		if msg.Method != "" {
			if c.eventFilter != nil && !c.eventFilter(msg.Method) {
				continue
			}
			select {
			case c.events <- &msg:
			default:
			}
		}
	}
}

func (c *Conn) Events() <-chan *Message { return c.events }

func (c *Conn) Done() <-chan struct{} { return c.done }

func (c *Conn) Send(method string, params any) *Message {
	if params == nil {
		params = struct{}{}
	}
	select {
	case <-c.done:
		return nil
	default:
	}
	c.mu.Lock()
	id := c.nextID
	c.nextID++
	ch := make(chan *Message, 1)
	c.pending[id] = ch
	c.mu.Unlock()
	buf := rpcEncodeBufPool.Get().(*bytes.Buffer)
	buf.Reset()
	enc := json.NewEncoder(buf)
	enc.SetEscapeHTML(false)
	err := enc.Encode(rpcRequest{ID: id, Method: method, Params: params})
	if err != nil {
		if buf.Cap() <= 2<<20 {
			rpcEncodeBufPool.Put(buf)
		}
		c.drop(id)
		return nil
	}
	data := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	wctx, cancel := context.WithTimeout(c.ctx, SendTimeout)
	defer cancel()
	deadline, _ := wctx.Deadline()
	writeErr := c.ws.WriteText(data, deadline)
	if buf.Cap() <= 2<<20 {
		rpcEncodeBufPool.Put(buf)
	}
	if writeErr != nil {
		c.drop(id)
		return nil
	}
	select {
	case msg := <-ch:
		return msg
	case <-wctx.Done():
		c.drop(id)
		return nil
	}
}

func (c *Conn) drop(id int) {
	c.mu.Lock()
	delete(c.pending, id)
	c.mu.Unlock()
}

func (c *Conn) Close() {
	_ = c.ws.Close()
	c.cancel()
}
