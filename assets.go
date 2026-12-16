package agyprism

import "embed"

// Release builds override Version via -ldflags "-X github.com/GaoGeng12138/AgyPrism.Version=x.y.z".
var Version = "0.5.3"

//go:embed core
var CoreFS embed.FS

//go:embed user/config.json user/custom.css user/custom.js user/i18n.override.json
var UserFS embed.FS

//go:embed SKILL.md
var PluginSkill []byte

//go:embed references/*.md
var PluginSkillRefs embed.FS

//go:embed assets/plugin/logo.svg
var PluginLogo []byte
