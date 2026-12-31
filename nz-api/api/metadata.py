from http.server import BaseHTTPRequestHandler

from api._shared import JsonErrors, handle_options, metadata, respond


class handler(JsonErrors, BaseHTTPRequestHandler):
    allowed = "GET"
    do_OPTIONS = handle_options

    def do_GET(self) -> None:
        respond(self, metadata)
