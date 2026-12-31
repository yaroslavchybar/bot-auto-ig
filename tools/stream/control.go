package main

import (
	"encoding/json"
	"sync"
	"sync/atomic"

	"github.com/jezek/xgb/xproto"
	"github.com/pion/webrtc/v4"
)

// Coordinates span 0..65535 along each axis of the displayed video.
type inputEvent struct {
	Type       string `json:"type"`
	Code       string `json:"code"`
	Down       bool   `json:"down"`
	X          uint16 `json:"x"`
	Y          uint16 `json:"y"`
	Button     byte   `json:"button"`
	Steps      int    `json:"steps"`
	Horizontal bool   `json:"horizontal"`
}

type controller struct {
	mu                    sync.Mutex
	closed                bool
	width, height         uint16
	keys                  map[string]byte
	heldKeys, heldButtons [256]bool
	inject                func(kind, detail byte, x, y int16)
	listen                func(clipboard func(), failed func())
	shutdown              func()
}

// Only the server-authorized manual display process has a controller.
func (c *controller) attach(pc *webrtc.PeerConnection, cancel func()) {
	var accepted atomic.Bool
	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		if dc.Label() != "control" || !dc.Ordered() || dc.MaxRetransmits() != nil ||
			dc.MaxPacketLifeTime() != nil || !accepted.CompareAndSwap(false, true) {
			_ = dc.Close()
			return
		}
		dc.OnClose(cancel)
		dc.OnError(func(error) { cancel() })
		dc.OnOpen(func() {
			if dc.SendText("ready") != nil {
				cancel()
				return
			}
			if c.listen != nil {
				go c.listen(func() {
					if dc.SendText("clipboard") != nil {
						cancel()
					}
				}, cancel)
			}
		})
		dc.OnMessage(func(m webrtc.DataChannelMessage) {
			var e inputEvent
			if !m.IsString || len(m.Data) > 256 || json.Unmarshal(m.Data, &e) != nil || !c.apply(e) {
				cancel()
			}
		})
	})
}

func (c *controller) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return
	}
	c.closed = true
	c.release()
	if c.shutdown != nil {
		c.shutdown()
	}
}

func (c *controller) release() {
	for i, down := range c.heldButtons {
		if down {
			c.inject(xproto.ButtonRelease, byte(i), 0, 0)
			c.heldButtons[i] = false
		}
	}
	for i, down := range c.heldKeys {
		if down {
			c.inject(xproto.KeyRelease, byte(i), 0, 0)
			c.heldKeys[i] = false
		}
	}
}

func coordinate(value, size uint16) int16 {
	return int16((uint32(value)*uint32(size-1) + 32767) / 65535)
}

func (c *controller) apply(e inputEvent) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return false
	}
	move := func() {
		c.inject(xproto.MotionNotify, 0, coordinate(e.X, c.width), coordinate(e.Y, c.height))
	}
	switch e.Type {
	case "release":
		c.release()
	case "key":
		code := c.keys[e.Code]
		if code == 0 || c.heldKeys[code] == e.Down {
			return true
		}
		c.heldKeys[code] = e.Down
		if e.Down {
			c.inject(xproto.KeyPress, code, 0, 0)
		} else {
			c.inject(xproto.KeyRelease, code, 0, 0)
		}
	case "move":
		move()
	case "button":
		if e.Button < 1 || (e.Button > 3 && e.Button != 8 && e.Button != 9) {
			return false
		}
		if c.heldButtons[e.Button] == e.Down {
			return true
		}
		move()
		c.heldButtons[e.Button] = e.Down
		if e.Down {
			c.inject(xproto.ButtonPress, e.Button, 0, 0)
		} else {
			c.inject(xproto.ButtonRelease, e.Button, 0, 0)
		}
	case "wheel":
		if e.Steps < -10 || e.Steps > 10 || e.Steps == 0 {
			return false
		}
		move()
		button := byte(5)
		if e.Horizontal {
			button += 2
		}
		if e.Steps < 0 {
			button--
			e.Steps = -e.Steps
		}
		for range e.Steps {
			c.inject(xproto.ButtonPress, button, 0, 0)
			c.inject(xproto.ButtonRelease, button, 0, 0)
		}
	default:
		return false
	}
	return true
}
