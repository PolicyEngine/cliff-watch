"""Run both Vercel handlers locally with python -m api."""

from http.server import ThreadingHTTPServer

from api import metadata, series

ROUTES = {"/api/metadata": metadata.handler, "/api/series": series.handler}


class LocalHandler(metadata.handler, series.handler):
    """Answer each path as its own handler does on Vercel."""

    @property
    def allowed(self):
        return ROUTES[self.path].allowed

    def send_error(self, code, message=None, explain=None):
        if code == 501 and self.path not in ROUTES:
            code, message = 404, None
        super().send_error(code, message, explain)

    def do_GET(self):
        self.answer("GET")

    def do_POST(self):
        self.answer("POST")

    def answer(self, method):
        route = ROUTES.get(self.path)
        if route is None:
            self.send_error(404)
        elif route.allowed != method:
            self.send_error(405)
        else:
            getattr(route, f"do_{method}")(self)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8000), LocalHandler) as server:
        server.serve_forever()
