from http.server import BaseHTTPRequestHandler

from api._shared import handle_options, read_json_body, respond, series


class handler(BaseHTTPRequestHandler):
    do_OPTIONS = handle_options

    def do_POST(self) -> None:
        respond(self, lambda: series(read_json_body(self)))
