package termtest

import (
	"testing"
)

func TestStartAppUsesTheProjectFolderAndTheServicesSocket(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	a := StartApp(t, s, AppOptions{Options: Options{Width: 60, Height: 20}})
	if a.Config.Folder != s.Folder || a.Config.Socket != s.Socket {
		t.Errorf("the app was started with folder %q and socket %q, want %q and %q", a.Config.Folder, a.Config.Socket, s.Folder, s.Socket)
	}
	a.WaitForText("chorale")
}

func TestStartAppCanStartInAnotherFolder(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	other := t.TempDir()
	a := StartApp(t, s, AppOptions{Options: Options{Width: 60, Height: 20}, Folder: other})
	if a.Config.Folder != other {
		t.Errorf("the app was started in %q, want %q", a.Config.Folder, other)
	}
}

func TestStartAppCanPutAProxyBetweenTheAppAndTheService(t *testing.T) {
	s := StartService(t, ServiceOptions{})
	a := StartApp(t, s, AppOptions{Options: Options{Width: 60, Height: 20}, Proxy: true})
	if a.Proxy == nil || a.Config.Socket != a.Proxy.Socket || a.Proxy.Socket == s.Socket {
		t.Errorf("the app's socket is %q and the proxy %v, want the proxy's own socket", a.Config.Socket, a.Proxy)
	}
}
