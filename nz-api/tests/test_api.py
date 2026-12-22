"""Exercise both Vercel handlers without binding a listener."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from io import BytesIO
from threading import Barrier

import pytest

from api import _shared, metadata, series
from nz_cliff_watch import childcare
from nz_cliff_watch.calculator import calculate_income_series, household_costs
from tests.families import COUPLE, EXAMPLE, PARTNERS, SINGLE


def http_response(request: bytes, handler=None):
    class Socket:
        def __init__(self):
            self.output = BytesIO()

        def makefile(self, *args):
            return BytesIO(request)

        def sendall(self, data):
            self.output.write(data)

    sock = Socket()
    path = request.split()[1].split(b"?")[0]
    endpoint = metadata if path == b"/api/metadata" else series
    (handler or endpoint.handler)(sock, ("127.0.0.1", 0), None)
    headers, body = sock.output.getvalue().split(b"\r\n\r\n", 1)
    status = int(headers.split()[1])
    assert (b"Allow: " in headers) == (status == 405)
    assert b"Access-Control-Allow-Origin: *" in headers
    if status == 204:
        assert b"Access-Control-Allow-Headers: Content-Type" in headers
        assert not body
        return status, None
    assert b"Content-Type: application/json" in headers
    assert b"Cache-Control: no-store" in headers
    assert b"X-Robots-Tag: noindex" in headers
    if request.startswith(b"HEAD"):
        assert not body
        return status, None
    assert f"Content-Length: {len(body)}\r\n".encode() in headers
    response = json.loads(body)
    if status >= 400:
        assert set(response) == {"error"}
        assert response["error"].endswith(".")
    return status, response


def post(body):
    headers = (
        f"POST /api/series HTTP/1.0\r\nContent-Length: {len(body)}\r\n\r\n".encode()
    )
    return http_response(headers + body)


def test_metadata_describes_costs_programs_and_input_limits():
    status, meta = http_response(b"GET /api/metadata HTTP/1.0\r\n\r\n")
    assert status == 200
    assert meta["year"] == "2027"
    assert meta["model_commit"] == "121464bc"
    assert meta["rulespec_commit"] == "7ec7e7c85572564649d4687dd6e8df6f09af5474"
    assert meta["max_dependents"] == 6
    assert meta["max_earned_income"] == 120_000
    assert meta["chart_max_earned_income"] == 2000 * meta["step"] == 1_000_000
    assert [cost["key"] for cost in meta["household_costs"]] == ["rent", "childcare"]
    for cost in meta["household_costs"]:
        assert cost["label"] and cost["short_label"] and cost["description"]
    payload = {"household": asdict(SINGLE), "max_earned_income": 0}
    status, result = post(json.dumps(payload).encode())
    assert status == 200
    programs = {program["key"] for program in meta["programs"]}
    assert programs == set(result["data"][0]["receiving"]) - {
        "earned_income",
        "partner_wages",
        "net_resources",
        "household_costs",
    }


@pytest.mark.parametrize("route", ["metadata", "series"])
def test_preflight(route):
    assert http_response(f"OPTIONS /api/{route} HTTP/1.0\r\n\r\n".encode()) == (
        204,
        None,
    )


def test_series_request_body_limit():
    body = json.dumps({"household": asdict(SINGLE), "max_earned_income": 0}).encode()
    assert post(body.ljust(16_384))[0] == 200
    assert post(body.ljust(16_385))[0] == 400
    assert (
        http_response(b"POST /api/series HTTP/1.0\r\nContent-Length: bad\r\n\r\n")[0]
        == 400
    )


@pytest.mark.parametrize(
    "body", [b"", b"{", b"\xff", b"null", b"[]", b'{"household":{}}']
)
def test_invalid_series_request(body):
    assert post(body)[0] == 400


@pytest.mark.parametrize("field", ["steps", "max_income", "year"])
def test_misspelled_options_are_refused(field):
    body = json.dumps({"household": asdict(SINGLE), field: 1}).encode()
    status, response = post(body)
    assert status == 400
    assert "max_earned_income" in response["error"]


@pytest.mark.parametrize(
    "request_line",
    [
        "GET /api/series",
        "HEAD /api/series",
        "PUT /api/series",
        "POST /api/metadata",
        "DELETE /api/metadata",
    ],
)
def test_other_methods_get_the_usual_error(request_line):
    from api.__main__ import LocalHandler

    request = f"{request_line} HTTP/1.0\r\n\r\n".encode()
    assert http_response(request) == http_response(request, LocalHandler)
    assert http_response(request)[0] == 405


def test_no_access_log(capfd):
    for path in ("series", "metadata", "other"):
        for method in ("GET", "POST", "PUT"):
            http_response(f"{method} /api/{path}?rent=731 HTTP/1.0\r\n\r\n".encode())
    malformed = b"GET /api/series?rent=731 a week HTTP/1.0\r\n\r\n"
    assert http_response(malformed)[0] == 400
    assert capfd.readouterr() == ("", "")


def test_log_names_the_place_but_no_household_details(monkeypatch, caplog):
    def calculate(*args, **kwargs):
        raise RuntimeError("rent 731 a week")

    monkeypatch.setattr(_shared, "calculate_income_series", calculate)
    household = dict(asdict(SINGLE), weekly_rent=731)
    assert post(json.dumps({"household": household}).encode())[0] == 500
    (record,) = caplog.records
    assert "RuntimeError at" in record.getMessage()
    assert "731" not in caplog.text


def test_local_server_refuses_other_paths():
    from api.__main__ import LocalHandler

    for request in (
        b"GET /api/other",
        b"POST /other",
        b"PUT /api/other",
        b"OPTIONS /api/other",
        b"GET /api/other?a=/api/metadata",
    ):
        assert http_response(request + b" HTTP/1.0\r\n\r\n", LocalHandler)[0] == 404


def test_local_server_answers_both_routes():
    from api.__main__ import LocalHandler

    for request in (
        b"GET /api/metadata",
        b"GET /api/metadata?a=1",
        b"POST /api/metadata?a=1",
        b"GET /api/series?a=1",
        b"PUT /api/series?a=1",
        b"OPTIONS /api/series?a=1",
    ):
        request += b" HTTP/1.0\r\n\r\n"
        assert http_response(request, LocalHandler) == http_response(request)
    body = json.dumps({"household": asdict(SINGLE), "max_earned_income": 0}).encode()
    request = b"POST /api/series HTTP/1.0\r\nContent-Length: %d\r\n\r\n" % len(body)
    assert http_response(request + body, LocalHandler)[0] == 200


@pytest.mark.parametrize(
    "benefit,adults,children,status",
    [
        ("sole_parent_support", [40], [0, 13], 200),
        ("sole_parent_support", [40], [0, 14], 400),
        ("jobseeker_support", [40], [0, 14], 400),
        ("jobseeker_support", [40, 40], [0, 14], 200),
        ("jobseeker_support", [40, 40], [0], 400),
        ("none", [40], [0, 14], 200),
    ],
)
def test_birth_that_changes_the_benefit(benefit, adults, children, status):
    household = dict(
        asdict(SINGLE),
        adult_ages=adults,
        partners=len(adults) == 2,
        child_ages=children,
        childcare_hours=[0] * len(children),
        benefit=benefit,
    )
    body = json.dumps({"household": household, "max_earned_income": 0}).encode()
    actual, response = post(body)
    assert actual == status
    if status == 400:
        assert "when the baby is born" in response["error"]


def literal(household, field, text):
    """A request with one figure exactly as typed, which json.dumps would round first."""
    fields = {**asdict(household), field: "TYPED"}
    body = json.dumps({"household": fields, "max_earned_income": 0})
    return post(body.replace('"TYPED"', text).encode())


@pytest.mark.parametrize(
    "field,text",
    [
        ("partner_wages", "23999.999999999999"),
        ("partner_wages", "24000.000000000001"),
        ("partner_wages", "2399999999999999.9e-11"),
        ("cash_assets", "8100.0000000000001"),
        ("weekly_rent", "450.00000000000000001"),
        ("hourly_wage", "25.004999999999999999"),
        ("partner_hours", "1e-400"),
        ("childcare_hours", "[25.0000000000000001]"),
        ("childcare_hourly_fee", "9.0000000000000000" + "0" * 5_000 + "1"),
    ],
)
def test_figures_are_checked_as_typed(field, text):
    status, response = literal(PARTNERS, field, text)
    assert status == 400
    assert "two decimal places" in response["error"]


def test_assets_too_large_to_hold_their_cents():
    status, response = literal(PARTNERS, "cash_assets", "140737488355328.01")
    assert status == 400
    assert "1,000,000,000" in response["error"]


@pytest.mark.parametrize("text", ["1e-99999999999999999999", "1e99999999999999999999"])
def test_enormous_exponents_are_a_bad_request(text):
    status, response = literal(PARTNERS, "partner_wages", text)
    assert status == 400
    assert "exponents" in response["error"]


@pytest.mark.parametrize(
    "field,text",
    [
        ("partner_wages", "24000.000000000000"),
        ("partner_wages", "2.4e4"),
        ("weekly_rent", "450.0100"),
        ("partner_hours", "0.0"),
    ],
)
def test_typed_figures_that_need_no_rounding(field, text):
    household = (
        replace(PARTNERS, partner_wages=0, partner_hours=0)
        if text == "0.0"
        else PARTNERS
    )
    assert literal(household, field, text)[0] == 200


def test_costs_use_paid_hours_even_above_the_subsidy_cap():
    h = replace(
        EXAMPLE, weekly_rent=346.15, child_ages=[0, 2], childcare_hours=[80, 60]
    )
    assert household_costs(h) == {"rent": 17999.8, "childcare": 46800}


def test_input_limits():
    replace(PARTNERS, child_ages=[3] * 6, childcare_hours=[3] * 6, partner_hours=168)
    replace(EXAMPLE, weekly_rent=100_000)
    for rent in (100_000.01, 1e308):
        with pytest.raises(ValueError, match="100,000"):
            replace(EXAMPLE, weekly_rent=rent)
    with pytest.raises(ValueError, match="6 dependents"):
        replace(PARTNERS, child_ages=[3] * 7, childcare_hours=[3] * 7)
    with pytest.raises(ValueError, match="168 hours"):
        replace(PARTNERS, partner_hours=168.01)
    with pytest.raises(ValueError, match="1,000,000"):
        calculate_income_series(EXAMPLE, max_earned_income=1_000_001, step=2500)
    payload = {"household": asdict(SINGLE), "max_earned_income": 2001, "step": 1}
    assert post(json.dumps(payload).encode())[0] == 400


@pytest.mark.parametrize("age", [17, 18, 19, 20])
@pytest.mark.parametrize("position", ["single", "first", "second"])
def test_jobseeker_age_limit(age, position):
    ages = {"single": [age], "first": [age, 30], "second": [30, age]}[position]
    household = dict(asdict(SINGLE), adult_ages=ages)
    status, response = post(
        json.dumps({"household": household, "max_earned_income": 0}).encode()
    )
    if age == 17:
        assert status == 400
        assert "at least 18" in response["error"]
    elif age in (18, 19):
        assert status == 400
        assert response["error"] == (
            "We can't model Jobseeker Support for people aged 18 or 19 yet, "
            "because it now depends on their parents' income."
        )
    else:
        assert status == 200


def test_young_adults_can_calculate_without_jobseeker():
    household = dict(asdict(SINGLE), adult_ages=[18, 19], benefit="none")
    assert (
        post(json.dumps({"household": household, "max_earned_income": 0}).encode())[0]
        == 200
    )


@pytest.mark.parametrize(
    "failure,status,message",
    [
        ("timeout", 504, "timed out"),
        ("unverified", 500, None),
        ("start", 500, None),
        ("signal", 500, None),
        ("positive_exit", 422, "could not calculate"),
        ("bad_json", 422, "could not calculate"),
        ("bad_results", 422, "Invalid or incomplete"),
        ("excess_rent", 400, "100,000"),
        ("nonfinite", 500, None),
        ("unsupported", 500, None),
        ("invalid", 400, "Supply the household"),
        ("unexpected", 500, None),
        ("model_value_error", 500, None),
    ],
)
def test_api_status_codes(monkeypatch, failure, status, message):
    def calculate(*args, **kwargs):
        if failure == "unexpected":
            raise RuntimeError("internal details")
        if failure == "model_value_error":
            raise ValueError("internal details")
        if failure == "nonfinite":
            return {"rent": float("inf")}
        if failure == "unsupported":
            return {"unserialisable": object()}
        return childcare.annual_payments(EXAMPLE, [0], {"main": [0]})

    def run_engine(*args, **kwargs):
        if failure == "timeout":
            raise subprocess.TimeoutExpired("run-compiled", kwargs["timeout"])
        if failure == "start":
            raise OSError("Cannot start process")
        if failure in ("signal", "positive_exit"):
            raise subprocess.CalledProcessError(
                -9 if failure == "signal" else 1, "run-compiled"
            )
        return b"invalid" if failure == "bad_json" else b"{}"

    monkeypatch.setattr(_shared, "calculate_income_series", calculate)
    monkeypatch.setattr(subprocess, "check_output", run_engine)
    if failure == "unverified":
        monkeypatch.setenv("NZ_AXIOM_ENGINE", "missing-engine")
    payload = {} if failure == "invalid" else {"household": asdict(EXAMPLE)}
    if failure == "excess_rent":
        payload["household"]["weekly_rent"] = 1e308
    actual, response = post(json.dumps(payload).encode())
    assert actual == status
    if status == 500:
        assert response == {"error": "The NZ model could not calculate this case."}
    else:
        assert message in response["error"]


def test_concurrent_requests_match_serial():
    requests = [
        json.dumps(
            {"household": asdict(h), "max_earned_income": 60_000, "step": step}
        ).encode()
        for h, step in [
            (SINGLE, 3000),
            (COUPLE, 7500),
            (EXAMPLE, 5000),
            (PARTNERS, 4000),
        ]
    ]
    serial = [post(body) for body in requests]
    assert all(status == 200 for status, _ in serial)
    start = Barrier(len(requests))

    def calculate(body):
        start.wait()
        return post(body)

    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        assert list(pool.map(calculate, requests)) == serial
