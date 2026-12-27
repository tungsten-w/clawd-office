//go:build !linux

package claudestate

func codexLockedPaths(Options, string) map[int][]string { return map[int][]string{} }
