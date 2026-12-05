import http.server
import os
import ssl

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(BASE, "public")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)


server_address = ("0.0.0.0", 443)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(os.path.join(BASE, "localhost.pem"))
httpd = http.server.HTTPServer(server_address, Handler)
httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
print("running server")
httpd.serve_forever()
