package main

import (
	"os"
	"testing"
	"time"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xproto"
)

func TestInputBoundsAndRelease(t *testing.T) {
	type request struct {
		kind, detail byte
		x, y         int16
	}
	var calls []request
	c := controller{width: 1366, height: 960, keys: map[string]byte{"ShiftLeft": 50}, inject: func(kind, detail byte, x, y int16) { calls = append(calls, request{kind, detail, x, y}) }}
	if c.apply(inputEvent{Type: "wheel", Steps: 11}) || c.apply(inputEvent{Type: "button", Button: 255}) || len(calls) != 0 {
		t.Fatal("accepted invalid input")
	}
	c.apply(inputEvent{Type: "key", Code: "ShiftLeft", Down: true})
	c.apply(inputEvent{Type: "button", Button: 3, Down: true, X: 65535, Y: 65535})
	c.apply(inputEvent{Type: "release"})
	c.apply(inputEvent{Type: "wheel", Steps: -1, Y: 65535})
	c.close()
	if c.apply(inputEvent{Type: "move"}) {
		t.Fatal("closed controller accepted input")
	}
	want := []request{
		{xproto.KeyPress, 50, 0, 0}, {xproto.MotionNotify, 0, 1365, 959}, {xproto.ButtonPress, 3, 0, 0},
		{xproto.ButtonRelease, 3, 0, 0}, {xproto.KeyRelease, 50, 0, 0},
		{xproto.MotionNotify, 0, 0, 959}, {xproto.ButtonPress, 4, 0, 0}, {xproto.ButtonRelease, 4, 0, 0},
	}
	if len(calls) != len(want) {
		t.Fatal(calls)
	}
	for i, v := range want {
		if calls[i] != v {
			t.Fatalf("input %d: got %+v want %+v", i, calls[i], v)
		}
	}
}

// Only exercise the disposable X server explicitly provided by CI.
func TestDesktopInput(t *testing.T) {
	display := os.Getenv("IG_STREAM_TEST_DISPLAY")
	if display == "" {
		t.Skip("no isolated X display")
	}
	desktop, err := openDesktop(display)
	if err != nil {
		t.Fatal(err)
	}
	defer desktop.close()
	observer, err := xgb.NewConnDisplay(display)
	if err != nil {
		t.Fatal(err)
	}
	defer observer.Close()
	root := xproto.Setup(observer).Roots[0]
	check := func(pressed bool) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for {
			ptr, err := xproto.QueryPointer(observer, root.Root).Reply()
			if err != nil {
				t.Fatal(err)
			}
			keyboard, err := xproto.QueryKeymap(observer).Reply()
			if err != nil {
				t.Fatal(err)
			}
			code := desktop.keys["KeyA"]
			key := keyboard.Keys[code/8]&(1<<(code%8)) != 0
			button := ptr.Mask&xproto.KeyButMaskButton1 != 0
			if ptr.RootX == int16(root.WidthInPixels-1) && ptr.RootY == 0 && key == pressed && button == pressed {
				return
			}
			if time.Now().After(deadline) {
				t.Fatalf("pointer=%+v key=%v, wanted pressed=%v", ptr, key, pressed)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	desktop.apply(inputEvent{Type: "button", X: 65535, Button: 1, Down: true})
	desktop.apply(inputEvent{Type: "key", Code: "KeyA", Down: true})
	check(true)
	desktop.close()
	check(false)
}
