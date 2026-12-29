"""
Desktop + Mobile LAN HTTP Server for El Kontrollü Block Puzzle.
Zero external dependencies — uses only Python standard library.
"""
import functools
import http.server
import os
import socket
import socketserver
import webbrowser

PORT = 8765
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def get_lan_ip():
    """Returns the PC's local Wi-Fi / LAN IP address."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    lan_ip = get_lan_ip()
    local_url = f"http://localhost:{PORT}"
    phone_url = f"http://{lan_ip}:{PORT}"

    print("=" * 56)
    print("  EL KONTROLLU BLOCK PUZZLE (MASAUSTU + MOBIL)")
    print("=" * 56)
    print(f"  Masaustu adresi : {local_url}")
    if lan_ip != "127.0.0.1":
        print(f"  Telefon adresi  : {phone_url}")
        print("  (Telefonun bilgisayarla ayni Wi-Fi aginda olmali)")
    print("-" * 56)
    print("  NOT: Telefonda dokunmatik kontrol aninda calisir.")
    print("       Telefonda kamera el takibi icin HTTPS gerekir.")
    print("       Kapatmak icin bu pencereyi kapatabilirsin.")
    print("=" * 56)
    print()

    handler = functools.partial(
        http.server.SimpleHTTPRequestHandler, directory=BASE_DIR
    )

    try:
        with ReusableTCPServer(("0.0.0.0", PORT), handler) as httpd:
            webbrowser.open(local_url)
            httpd.serve_forever()
    except OSError as exc:
        print(f"Sunucu baslatilamadi (port {PORT} kullanimda olabilir): {exc}")
        print(f"Yine de tarayicidan acabilirsin: {local_url}")
        webbrowser.open(local_url)
    except KeyboardInterrupt:
        print("\nSunucu kapatildi.")


if __name__ == "__main__":
    main()
