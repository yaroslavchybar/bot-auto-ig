// A single authenticated display lease owns this viewer, input channel and encoder.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"strconv"
	"time"

	"github.com/pion/webrtc/v4"
)

func main() {
	if len(os.Args) != 4 || (os.Args[3] != "view" && os.Args[3] != "control") {
		os.Exit(2)
	}
	display, err := strconv.Atoi(os.Args[1])
	if err != nil || display < 100 || display > 149 {
		os.Exit(2)
	}
	ip := os.Args[2]
	if net.ParseIP(ip).To4() == nil {
		os.Exit(2)
	}
	var offer webrtc.SessionDescription
	if json.NewDecoder(io.LimitReader(os.Stdin, 65536)).Decode(&offer) != nil || offer.Type != webrtc.SDPTypeOffer {
		os.Exit(2)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { _, _ = io.Copy(io.Discard, os.Stdin); cancel() }()
	screen := fmt.Sprintf(":%d", display)
	var input *controller
	if os.Args[3] == "control" {
		input, err = openDesktop(screen)
		if err != nil {
			os.Exit(1)
		}
	}
	if stream(ctx, ip, offer, os.Stdout, desktopSource(screen, input != nil), input) != nil {
		os.Exit(1)
	}
}

func desktopSource(screen string, manual bool) []string {
	// Manual sessions already show the local pointer. A second one in the video trails it.
	drawMouse := "1"
	if manual {
		drawMouse = "0"
	}
	return []string{"-f", "x11grab", "-draw_mouse", drawMouse, "-framerate", "24", "-video_size", "1366x960", "-i", screen + ".0"}
}

func stream(parent context.Context, ip string, offer webrtc.SessionDescription, output io.Writer, source []string, input *controller) error {
	if input != nil {
		defer input.close()
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	var settings webrtc.SettingEngine
	settings.SetLite(true)
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	settings.SetICETimeouts(6*time.Second, 10*time.Second, 2*time.Second)
	if err := settings.SetEphemeralUDPPortRange(52000, 52007); err != nil {
		return err
	}
	if ip != "" {
		settings.SetNAT1To1IPs([]string{ip}, webrtc.ICECandidateTypeHost)
	}
	media := &webrtc.MediaEngine{}
	codec := webrtc.RTPCodecCapability{
		MimeType: webrtc.MimeTypeH264, ClockRate: 90000,
		SDPFmtpLine:  "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
		RTCPFeedback: []webrtc.RTCPFeedback{{Type: "nack"}, {Type: "nack", Parameter: "pli"}},
	}
	if err := media.RegisterCodec(webrtc.RTPCodecParameters{RTPCodecCapability: codec, PayloadType: 102}, webrtc.RTPCodecTypeVideo); err != nil {
		return err
	}
	pc, err := webrtc.NewAPI(webrtc.WithMediaEngine(media), webrtc.WithSettingEngine(settings)).NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return err
	}
	defer pc.Close()
	if input != nil {
		input.attach(pc, cancel)
	}
	connected := make(chan struct{}, 1)
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		switch s {
		case webrtc.PeerConnectionStateConnected:
			select {
			case connected <- struct{}{}:
			default:
			}
		case webrtc.PeerConnectionStateDisconnected, webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed:
			cancel()
		}
	})
	track, err := webrtc.NewTrackLocalStaticRTP(codec, "video", "desktop")
	if err != nil {
		return err
	}
	sender, err := pc.AddTrack(track)
	if err != nil {
		return err
	}
	go func() {
		for {
			if _, _, err := sender.ReadRTCP(); err != nil {
				return
			}
		}
	}()
	if err = pc.SetRemoteDescription(offer); err != nil {
		return err
	}
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return err
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err = pc.SetLocalDescription(answer); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-gathered:
	}
	if err = json.NewEncoder(output).Encode(pc.LocalDescription()); err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(8 * time.Second):
		return errors.New("ICE timed out")
	case <-connected:
	}

	// Start capture only after ICE and DTLS succeed. FFmpeg handles RTP fragmentation.
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		return err
	}
	defer socket.Close()
	args := append([]string{"-nostdin", "-loglevel", "error"}, source...)
	args = append(args, "-an", "-vf", "scale=1024:720:flags=fast_bilinear", "-pix_fmt", "yuv420p",
		"-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-tune", "zerolatency",
		"-profile:v", "baseline", "-level", "3.1", "-g", "24", "-crf", "24", "-maxrate", "1800k", "-bufsize", "600k",
		"-f", "rtp", "-payload_type", "102", "rtp://"+socket.LocalAddr().String()+"?pkt_size=1150")
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	if err = cmd.Start(); err != nil {
		return err
	}
	defer func() { cancel(); _ = cmd.Wait() }()
	closeOnCancel := context.AfterFunc(ctx, func() { _ = socket.Close() })
	defer closeOnCancel()
	buffer := make([]byte, 1500)
	for {
		if err = socket.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
			return err
		}
		n, err := socket.Read(buffer)
		if err != nil {
			return err
		}
		if _, err = track.Write(buffer[:n]); err != nil {
			return err
		}
	}
}
