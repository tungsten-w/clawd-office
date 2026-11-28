package sprites

// Regenerate the embedded frames from a clawd-stickers clone:
//   CLAWD_STICKERS=/path/to/clawd-stickers go generate ./internal/sprites
//go:generate go run ../../tools/spriteconv -out data -anims idle=coffee,working=todo,thinking=thinking,waiting=proceed,sleeping=sleep,error=error,delegating=subagents
//go:generate go run ../../tools/spriteconv -out data/moments -all
