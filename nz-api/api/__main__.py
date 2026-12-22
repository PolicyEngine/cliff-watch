"""Run both Vercel handlers locally with python -m api."""

from http.server import ThreadingHTTPServer

from api import metadata, series


class LocalHandler(metadata.handler, series.handler):
    def do_GET(self):
        if self.path == "/api/metadata":
            return super().do_GET()
        self.send_error(404)

    def do_POST(self):
        if self.path == "/api/series":
            return super().do_POST()
        self.send_error(404)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8000), LocalHandler) as server:
        server.serve_forever()
