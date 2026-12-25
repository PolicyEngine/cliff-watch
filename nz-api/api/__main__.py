"""Run both Vercel handlers locally with python -m api."""

from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit

from api import metadata, series

ROUTES = {"/api/metadata": metadata.handler, "/api/series": series.handler}


class LocalHandler(metadata.handler, series.handler):
    """Answer each path as its own handler does on Vercel."""

    @property
    def route(self):
        return ROUTES.get(urlsplit(self.path).path)

    @property
    def allowed(self):
        return self.route.allowed

    def send_error(self, code, message=None, explain=None):
        if code == 501 and self.route is None:
            code, message = 404, None
        super().send_error(code, message, explain)

    def do_GET(self):
        self.answer("GET")

    def do_POST(self):
        self.answer("POST")

    def do_OPTIONS(self):
        self.answer("OPTIONS")

    def answer(self, method):
        if self.route is None:
            self.send_error(404)
        elif method not in (self.route.allowed, "OPTIONS"):
            self.send_error(405)
        else:
            getattr(self.route, f"do_{method}")(self)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8000), LocalHandler) as server:
        server.serve_forever()
