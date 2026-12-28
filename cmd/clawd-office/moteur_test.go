package main

import (
	"errors"
	"testing"
)

func TestReadTurn(t *testing.T) {
	lines := `{"type":"system"}` + "\n" + `{"type":"assistant","message":{}}` + "\n"
	if x := readTurn([]byte(lines+`{"type":"result","result":"ok","total_cost_usd":0.5}`+"\n"), "", nil); x.Cost != 0.5 || x.Error != "" {
		t.Errorf("%+v", x)
	}
	if x := readTurn([]byte(lines+`{"type":"result","is_error":true,"result":"You've hit your limit"}`), "", errors.New("exit 1")); !x.Limit || x.Error == "" {
		t.Errorf("%+v", x)
	}
	if x := readTurn([]byte(lines), "", errors.New("killed")); x.Error == "" || x.Limit {
		t.Errorf("cut: %+v", x)
	}
	if x := readTurn([]byte(lines+`{"type":"result","result":"","structured_output":{"resume":"x"},"total_cost_usd":1}`), "", nil); x.Result != `{"resume":"x"}` || x.Error != "" {
		t.Errorf("judge: %+v", x)
	}
	if x := readTurn(nil, "boum\n", errors.New("exit 1")); x.Error != "boum" {
		t.Errorf("%+v", x)
	}
}
