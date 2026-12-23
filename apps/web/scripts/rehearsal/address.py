# The address that the settings of the rehearsal name (kept for documentation, RFC 5737), as an alias of the loopback
# interface. The app refuses to look at a customer's domain that leads to an internal address, so 127.0.0.1 will not do.
import fcntl, socket, struct, sys

SIOCGIFFLAGS, SIOCSIFFLAGS, SIOCSIFADDR, SIOCSIFNETMASK, IFF_UP = 0x8913, 0x8914, 0x8916, 0x891C, 1
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
if sys.argv[1:] == ['remove']:
    try:
        _, flags = struct.unpack('16sH22x', fcntl.ioctl(s, SIOCGIFFLAGS, struct.pack('16s24x', b'lo:9')))
        fcntl.ioctl(s, SIOCSIFFLAGS, struct.pack('16sH22x', b'lo:9', flags & ~IFF_UP))
    except OSError:
        pass  # it was not there
else:
    for request, value in ((SIOCSIFADDR, '203.0.113.10'), (SIOCSIFNETMASK, '255.255.255.255')):
        fcntl.ioctl(s, request, struct.pack('16sH2s4s8x', b'lo:9', socket.AF_INET, b'\0\0', socket.inet_aton(value)))
