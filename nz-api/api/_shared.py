import json
import logging
import traceback
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler

from nz_cliff_watch.calculator import (
    HouseholdInput,
    InputError,
    calculate_income_series,
)
from nz_cliff_watch.childcare import REVISION, ChildcareError, ChildcareTimeout
from nz_cliff_watch.config import (
    CHART_MAX_EARNINGS,
    HOUSEHOLD_COSTS,
    MAX_DEPENDENTS,
    MAX_EARNINGS,
    MODEL_COMMIT,
    PERIOD,
    PROGRAMS,
    STEP,
)

SERIES_FIELDS = ("household", "min_earned_income", "max_earned_income", "step")


def metadata():
    return {
        "year": PERIOD,
        "model_commit": MODEL_COMMIT,
        "programs": PROGRAMS,
        "rulespec_commit": REVISION,
        "max_earned_income": MAX_EARNINGS,
        "step": STEP,
        "household_costs": HOUSEHOLD_COSTS,
        "max_dependents": MAX_DEPENDENTS,
        "chart_max_earned_income": CHART_MAX_EARNINGS,
    }


def series(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("household"), dict):
        raise InputError("Supply the household details.")
    unknown = payload.keys() - SERIES_FIELDS
    if unknown:
        raise InputError(f"Use only these fields: {', '.join(SERIES_FIELDS)}.")
    fields = payload["household"]
    if "childcare_hours" in fields and fields["childcare_hours"] is None:
        raise InputError("Supply a list of childcare hours.")
    try:
        household = HouseholdInput(**fields)
    except TypeError as error:
        raise InputError("Check the household fields.") from error
    return calculate_income_series(
        household,
        min_earned_income=payload.get("min_earned_income", 0),
        max_earned_income=payload.get("max_earned_income", MAX_EARNINGS),
        step=payload.get("step", STEP),
    )


def typed_decimal(text):
    """Check a number as it was typed. As a float, 23999.999999999999 is already 24000."""
    try:
        _, digits, exponent = Decimal(text).as_tuple()
    except InvalidOperation as error:  # An exponent of 19 digits or more
        raise InputError("Enter numbers without very large exponents.") from error
    decimals = "".join(map(str, digits)).rstrip("0")
    if decimals and len(digits) - len(decimals) + exponent < -2:
        raise InputError("Enter numbers with no more than two decimal places.")
    return float(text)


def read_json_body(handler: BaseHTTPRequestHandler):
    try:
        length = int(handler.headers.get("Content-Length", "0"))
        if not 0 < length <= 16_384:
            raise ValueError
        body = handler.rfile.read(length)
        if len(body) != length:
            raise ValueError
        return json.loads(body, parse_float=typed_decimal)
    except InputError:
        raise
    except (ValueError, RecursionError) as error:
        raise InputError("Supply a JSON object of at most 16,384 bytes.") from error


def send(handler: BaseHTTPRequestHandler, status, body):
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Robots-Tag", "noindex")
    handler.send_header("Access-Control-Allow-Origin", "*")
    if status == 405:
        handler.send_header("Allow", f"{handler.allowed}, OPTIONS")
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


class JsonErrors:
    """Answer methods a route doesn't have in the same form as every other error."""

    def log_message(self, *args):
        """Keep no access log. The first line of a request can hold what someone typed."""

    def send_error(self, code, message=None, explain=None):
        if code == 501:
            code = 405
        if code == 405:
            message = "Use GET for metadata and POST for series"
        body = json.dumps({"error": f"{message or 'Check the request'}."}).encode()
        send(self, code, body)


def handle_options(handler: BaseHTTPRequestHandler):
    handler.send_response(204)
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Access-Control-Allow-Headers", "Content-Type")
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    handler.end_headers()


def respond(handler: BaseHTTPRequestHandler, build):
    try:
        body = json.dumps(build(), allow_nan=False).encode()
        status = 200
    except InputError as error:
        status, body = 400, json.dumps({"error": str(error)}).encode()
    except ChildcareTimeout as error:
        status, body = 504, json.dumps({"error": str(error)}).encode()
    except ChildcareError as error:
        status, body = 422, json.dumps({"error": str(error)}).encode()
    except Exception as error:  # noqa: BLE001 - never expose model or serialisation errors
        # The message can hold household details, so log only where it happened.
        frame = traceback.extract_tb(error.__traceback__)[-1]
        logging.getLogger(__name__).error(
            "%s at %s:%s", type(error).__name__, frame.filename, frame.lineno
        )
        status, body = 500, b'{"error": "The NZ model could not calculate this case."}'
    send(handler, status, body)
