from http.server import BaseHTTPRequestHandler

from api._shared import handle_options, metadata, respond


class handler(BaseHTTPRequestHandler):
    do_OPTIONS = handle_options

    def do_GET(self) -> None:
        respond(self, metadata)
