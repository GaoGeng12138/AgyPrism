package cdp

import "testing"

func TestShouldWakeForConversation(t *testing.T) {
	idleHome := &target{}
	if !idleHome.shouldWakeForConversation("conv-a") {
		t.Fatal("停留在欢迎页（无活跃会话）的窗口应被唤醒以刷新全局账本")
	}

	viewingA := &target{activeCids: []string{"conv-a"}}
	if !viewingA.shouldWakeForConversation("conv-a") {
		t.Fatal("正在查看 conv-a 的窗口应被 conv-a 变更唤醒")
	}
	if viewingA.shouldWakeForConversation("conv-b") {
		t.Fatal("正在查看 conv-a 的窗口不应被无关会话 conv-b 唤醒")
	}
}
