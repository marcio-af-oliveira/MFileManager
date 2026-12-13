package discovery

import (
	"strings"
	"testing"
)

const sampleMountInfo = `22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw
23 22 0:20 / /proc rw,nosuid shared:5 - proc proc rw
24 22 0:21 / /sys rw,nosuid shared:6 - sysfs sysfs rw
25 22 0:22 / /dev rw,nosuid shared:2 - tmpfs udev rw
26 22 0:23 / /run rw,nosuid shared:7 - tmpfs tmpfs rw
27 22 0:24 / /tmp rw shared:8 - tmpfs tmpfs rw
30 22 7:1 / /snap/core/1 ro shared:9 - squashfs /dev/loop1 ro
31 22 8:17 / /mnt/nvme-1 rw,noatime shared:10 - xfs /dev/nvme0n1p1 rw
32 22 8:33 / /media/marcio/USB\040DRIVE rw shared:11 - vfat /dev/sdb1 rw
33 22 0:40 / /srv/backup ro,relatime shared:12 - ext4 /dev/sdc1 ro
34 22 0:41 / /mnt/share rw - cifs //nas/share rw
35 22 0:42 / /var/lib/docker/overlay2/x rw - overlay overlay rw
`

func TestParseMountInfoKeepsRealFilesystems(t *testing.T) {
	drives, err := ParseMountInfo(strings.NewReader(sampleMountInfo))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Drive{}
	for _, d := range drives {
		got[d.MountPoint] = d
	}

	for _, want := range []string{"/", "/tmp", "/mnt/nvme-1", "/media/marcio/USB DRIVE", "/srv/backup", "/mnt/share"} {
		if _, ok := got[want]; !ok {
			t.Errorf("expected mount %q to be kept; got %v", want, keys(got))
		}
	}
	for _, unwanted := range []string{"/proc", "/sys", "/dev", "/run", "/snap/core/1", "/var/lib/docker/overlay2/x"} {
		if _, ok := got[unwanted]; ok {
			t.Errorf("pseudo mount %q should be excluded", unwanted)
		}
	}
}

func TestParseMountInfoMarksRemovableAndReadOnly(t *testing.T) {
	saved := deviceRemovable
	t.Cleanup(func() { deviceRemovable = saved })
	deviceRemovable = func(source string) bool { return source == "/dev/sdc1" }

	drives, err := ParseMountInfo(strings.NewReader(sampleMountInfo))
	if err != nil {
		t.Fatal(err)
	}
	byMount := map[string]Drive{}
	for _, d := range drives {
		byMount[d.MountPoint] = d
	}

	if !byMount["/media/marcio/USB DRIVE"].Removable {
		t.Error("USB drive under /media should be removable")
	}
	if !byMount["/srv/backup"].Removable {
		t.Error("device flagged removable by the kernel should be removable")
	}
	if byMount["/"].Removable {
		t.Error("root filesystem on an internal disk should not be removable")
	}
	if byMount["/mnt/nvme-1"].Removable {
		t.Error("internal nvme device should not be removable")
	}
	if !byMount["/srv/backup"].ReadOnly {
		t.Error("ro mount should report ReadOnly")
	}
	if byMount["/mnt/nvme-1"].ReadOnly {
		t.Error("rw mount should not report ReadOnly")
	}
	if byMount["/media/marcio/USB DRIVE"].Source != "/dev/sdb1" {
		t.Errorf("source = %q", byMount["/media/marcio/USB DRIVE"].Source)
	}
}

func TestUnescapeMountField(t *testing.T) {
	cases := map[string]string{
		`/plain`:         `/plain`,
		`/a\040b`:        `/a b`,
		`/tab\011here`:   "/tab\there",
		`/back\134slash`: `/back\slash`,
		`/trailing\04`:   `/trailing\04`,
	}
	for in, want := range cases {
		if got := unescapeMountField(in); got != want {
			t.Errorf("unescape(%q) = %q, want %q", in, got, want)
		}
	}
}

func keys(m map[string]Drive) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}
