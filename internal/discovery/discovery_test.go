package discovery

import "testing"

const sample = `{"netbirdIp":"100.64.0.1/16","fqdn":"helium.netbird.example","peers":{"total":3,"connected":2,"details":[
 {"fqdn":"neon.netbird.example","netbirdIp":"100.64.0.3","status":"Connected"},
 {"fqdn":"carbon.netbird.example","netbirdIp":"100.64.0.4","status":"Idle"},
 {"fqdn":"broken","netbirdIp":"","status":"Connected"}]}}`

func TestParse(t *testing.T) {
	ms, err := Parse([]byte(sample))
	if err != nil {
		t.Fatal(err)
	}
	if len(ms) != 3 {
		t.Fatalf("%+v", ms)
	}
	if !ms[0].Self || ms[0].Name != "helium" || ms[0].IP != "100.64.0.1" {
		t.Fatalf("self: %+v", ms[0])
	}
	if ms[1].Name != "carbon" || ms[2].Name != "neon" || ms[1].Status != "Idle" {
		t.Fatalf("peers: %+v", ms[1:])
	}
}
