package main

import (
	"errors"
	"strconv"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/xfixes"
	"github.com/jezek/xgb/xproto"
	"github.com/jezek/xgb/xtest"
)

func openDesktop(display string) (*controller, error) {
	conn, err := xgb.NewConnDisplay(display)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err != nil {
			conn.Close()
		}
	}()
	if err = xtest.Init(conn); err != nil {
		return nil, err
	}
	if _, err = xtest.GetVersion(conn, 2, 2).Reply(); err != nil {
		return nil, err
	}
	if err = xfixes.Init(conn); err != nil {
		return nil, err
	}
	if _, err = xfixes.QueryVersion(conn, 5, 0).Reply(); err != nil {
		return nil, err
	}
	info := xproto.Setup(conn)
	root := info.Roots[0]
	clip, err := xproto.InternAtom(conn, false, 9, "CLIPBOARD").Reply()
	if err != nil {
		return nil, err
	}
	if err = xfixes.SelectSelectionInputChecked(conn, root.Root, clip.Atom, xfixes.SelectionEventMaskSetSelectionOwner).Check(); err != nil {
		return nil, err
	}
	mapping, err := xproto.GetKeyboardMapping(conn, info.MinKeycode, byte(info.MaxKeycode-info.MinKeycode+1)).Reply()
	if err != nil {
		return nil, err
	}
	keys := keyboardCodes(byte(info.MinKeycode), mapping)
	if keys["KeyA"] == 0 || keys["ControlLeft"] == 0 {
		err = errors.New("desktop keyboard unavailable")
		return nil, err
	}
	return &controller{
		width: root.WidthInPixels, height: root.HeightInPixels, keys: keys,
		inject: func(kind, detail byte, x, y int16) {
			xtest.FakeInput(conn, kind, detail, 0, root.Root, x, y, 0)
		},
		listen: func(clipboard, failed func()) {
			for {
				event, err := conn.WaitForEvent()
				if err != nil || event == nil {
					failed()
					return
				}
				if changed, ok := event.(xfixes.SelectionNotifyEvent); ok && changed.Owner != 0 {
					clipboard()
				}
			}
		},
		shutdown: func() { conn.Sync(); conn.Close() },
	}, nil
}

// Resolve browser physical keys against this X server's keyboard map.
// The server applies Shift and other modifiers, including during shortcuts.
func keyboardCodes(first byte, mapping *xproto.GetKeyboardMappingReply) map[string]byte {
	symbols := map[string]xproto.Keysym{
		"Escape": 0xff1b, "Tab": 0xff09, "Enter": 0xff0d, "Backspace": 0xff08, "Space": ' ',
		"ShiftLeft": 0xffe1, "ShiftRight": 0xffe2, "ControlLeft": 0xffe3, "ControlRight": 0xffe4,
		"AltLeft": 0xffe9, "AltRight": 0xffea, "MetaLeft": 0xffeb, "MetaRight": 0xffec,
		"CapsLock": 0xffe5, "NumLock": 0xff7f, "ContextMenu": 0xff67,
		"Insert": 0xff63, "Delete": 0xffff, "Home": 0xff50, "End": 0xff57, "PageUp": 0xff55, "PageDown": 0xff56,
		"ArrowLeft": 0xff51, "ArrowUp": 0xff52, "ArrowRight": 0xff53, "ArrowDown": 0xff54,
		"Backquote": 96, "Minus": '-', "Equal": '=', "BracketLeft": '[', "BracketRight": ']', "Backslash": 92,
		"Semicolon": ';', "Quote": 39, "Comma": ',', "Period": '.', "Slash": '/',
		"NumpadEnter": 0xff8d, "NumpadAdd": 0xffab, "NumpadSubtract": 0xffad,
		"NumpadMultiply": 0xffaa, "NumpadDivide": 0xffaf, "NumpadDecimal": 0xffae,
	}
	for i := 0; i < 26; i++ {
		symbols["Key"+string(rune('A'+i))] = xproto.Keysym('a' + i)
	}
	for i := 0; i < 10; i++ {
		symbols["Digit"+strconv.Itoa(i)] = xproto.Keysym('0' + i)
		symbols["Numpad"+strconv.Itoa(i)] = xproto.Keysym(0xffb0 + i)
	}
	for i := 1; i <= 12; i++ {
		symbols["F"+strconv.Itoa(i)] = xproto.Keysym(0xffbd + i)
	}
	codes := make(map[xproto.Keysym]byte)
	stride := int(mapping.KeysymsPerKeycode)
	for col := 0; col < stride; col++ {
		for i := col; i < len(mapping.Keysyms); i += stride {
			if sym := mapping.Keysyms[i]; sym != 0 && codes[sym] == 0 {
				codes[sym] = first + byte(i/stride)
			}
		}
	}
	keys := make(map[string]byte)
	for name, sym := range symbols {
		keys[name] = codes[sym]
	}
	return keys
}
