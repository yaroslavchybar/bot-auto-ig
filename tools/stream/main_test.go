package main

import (
	"context"
	"encoding/json"
	"io"
	"os/exec"
	"slices"
	"testing"
	"time"

	"github.com/jezek/xgb/xproto"
	"github.com/pion/webrtc/v4"
)

func TestDesktopCursor(t *testing.T) {
	for _, tc := range []struct {
		manual bool
		want   string
	}{{true, "0"}, {false, "1"}} {
		args := desktopSource(":100", tc.manual)
		mouse, input := slices.Index(args, "-draw_mouse"), slices.Index(args, "-i")
		if mouse < 0 || mouse+1 >= input || args[mouse+1] != tc.want {
			t.Errorf("manual=%t: want -draw_mouse %s before -i, got %v", tc.manual, tc.want, args)
		}
	}
}

func TestH264Loopback(t *testing.T) {
	t.Run("view", func(t *testing.T) { loopback(t, false) })
	t.Run("control", func(t *testing.T) { loopback(t, true) })
}

func loopback(t *testing.T, manual bool) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("FFmpeg unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer pc.Close()
	_, err = pc.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly})
	if err != nil {
		t.Fatal(err)
	}
	received := make(chan string, 1)
	pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		for {
			p, _, err := track.ReadRTP()
			if err != nil {
				return
			}
			if p.Marker && len(p.Payload) > 0 {
				received <- track.Codec().MimeType
				return
			}
		}
	})
	var input *controller
	var dc *webrtc.DataChannel
	events := make(chan byte, 8)
	if manual {
		input = &controller{width: 1366, height: 960, keys: map[string]byte{"KeyA": 38},
			inject: func(kind, detail byte, x, y int16) { events <- kind },
		}
		dc, err = pc.CreateDataChannel("control", nil)
		if err != nil {
			t.Fatal(err)
		}
		dc.OnMessage(func(m webrtc.DataChannelMessage) {
			if string(m.Data) == "ready" {
				_ = dc.SendText(`{"type":"key","code":"KeyA","down":true}`)
				_ = dc.SendText(`{"type":"button","button":1,"down":true,"x":100,"y":200}`)
			}
		})
	}
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = pc.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	reader, writer := io.Pipe()
	defer reader.Close()
	done := make(chan error, 1)
	go func() {
		err := stream(ctx, "", offer, writer, []string{"-re", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24"}, input)
		writer.CloseWithError(err)
		done <- err
	}()
	var answer webrtc.SessionDescription
	if err = json.NewDecoder(reader).Decode(&answer); err != nil {
		t.Fatal(err)
	}
	if err = pc.SetRemoteDescription(answer); err != nil {
		t.Fatal(err)
	}
	select {
	case codec := <-received:
		if codec != webrtc.MimeTypeH264 {
			t.Fatal(codec)
		}
	case err := <-done:
		t.Fatal(err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	check := func(want byte) {
		t.Helper()
		select {
		case got := <-events:
			if got != want {
				t.Fatalf("input %d, want %d", got, want)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("missing input %d", want)
		}
	}
	if manual {
		check(xproto.KeyPress)
		check(xproto.MotionNotify)
		check(xproto.ButtonPress)
		if err = dc.Close(); err != nil {
			t.Fatal(err)
		}
	} else {
		cancel()
	}
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("encoder leaked")
	}
	if manual {
		check(xproto.ButtonRelease)
		check(xproto.KeyRelease)
	}
}
