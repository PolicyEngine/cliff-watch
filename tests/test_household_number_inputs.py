"""The API gives the model numbers and refuses other text.

`post` runs each test on Vercel's functions and on the Modal app. The Modal app
needs FastAPI, which the locked environment leaves out.
"""

from __future__ import annotations

import copy
import json
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import pytest

policyengine_us = pytest.importorskip("policyengine_us")

from api import _shared, calculate, households, series
from cliff_watch import calculator, series_request

YEAR = 2026
HOUSEHOLD = {
    "state": "GA",
    "zip": "30303",
    "year": YEAR,
    "earned_income": 27_500,
    "people": [{"kind": "adult", "age": 30}, {"kind": "child", "age": 4}],
}
# At some of these wages the household gets SNAP in part of the year, so the
# series runs the model a second time with SNAP turned off.
WINDOW = {"min_earned_income": 26_500, "max_earned_income": 29_000, "step": 500}
REQUESTS = {"calculate": HOUSEHOLD, "series": HOUSEHOLD | WINDOW}
OTHER_TEXT = ["abc", "12 apples", "1,200", "nan", ""]


@pytest.fixture(params=["vercel", "modal"])
def post(request):
    """Post a payload to a route; returns the status and the answer."""
    if request.param == "modal":
        pytest.importorskip("httpx")
        testclient = pytest.importorskip("fastapi.testclient")
        from cliff_watch.modal_api import create_app

        client = testclient.TestClient(create_app())

        def send(route, payload):
            response = client.post(f"/api/{route}", json=payload)
            return response.status_code, response.json()

        yield send
        return

    servers = {
        name: ThreadingHTTPServer(("127.0.0.1", 0), module.handler)
        for name, module in {
            "calculate": calculate,
            "series": series,
            "households": households,
        }.items()
    }
    for server in servers.values():
        threading.Thread(target=server.serve_forever, daemon=True).start()

    def send(route, payload):
        port = servers[route].server_port
        try:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/", json.dumps(payload).encode()
            ) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    yield send
    for server in servers.values():
        server.shutdown()
        server.server_close()


def _forget_answers():
    _shared._household_cached.cache_clear()
    _shared._household_types_cached.cache_clear()
    series_request._series_cached.cache_clear()


@pytest.fixture
def given_to_the_model(monkeypatch):
    """The households the API builds simulations from."""
    received = []

    class Simulation(policyengine_us.Simulation):
        def __init__(self, situation):
            received.append(copy.deepcopy(situation))
            super().__init__(situation=situation)

    monkeypatch.setattr(policyengine_us, "Simulation", Simulation)
    _forget_answers()
    yield received
    _forget_answers()


def _give_the_adult_this_age(monkeypatch, age):
    """Put a value in the finished household, past the request's own checks."""
    for name in ("build_household_situation", "build_household_variation_situation"):
        build = getattr(calculator, name)

        def with_age(*args, build=build, **kwargs):
            situation = build(*args, **kwargs)
            situation["people"]["adult_1"]["age"] = {YEAR: age}
            return situation

        monkeypatch.setattr(calculator, name, with_age)


def test_an_ordinary_household_is_unchanged(post, given_to_the_model):
    status, _ = post("calculate", HOUSEHOLD)
    assert status == 200
    # The second simulation has the raise that the cliff measure compares.
    raised = HOUSEHOLD | {"earned_income": 27_500 + calculator.DEFAULT_CLIFF_DELTA}
    assert given_to_the_model == [
        calculator.build_household_situation(
            calculator.household_input_from_dict(household)
        )
        for household in (HOUSEHOLD, raised)
    ]


def test_an_ordinary_series_is_unchanged(post, given_to_the_model):
    status, _ = post("series", HOUSEHOLD | WINDOW)
    assert status == 200
    expected = calculator.build_household_variation_situation(
        calculator.household_input_from_dict(HOUSEHOLD),
        min_earned_income=26_500,
        max_earned_income=29_000,
        count=6,
    )
    without_snap = copy.deepcopy(expected)
    without_snap["spm_units"]["spm_unit"]["takes_up_snap_if_eligible"] = {YEAR: False}
    assert given_to_the_model == [expected, without_snap]


@pytest.mark.parametrize("route", ["calculate", "series"])
def test_number_text_gives_the_model_and_the_visitor_the_same_numbers(
    post, given_to_the_model, monkeypatch, route
):
    expected = post(route, REQUESTS[route])
    assert expected[0] == 200
    numbers = list(given_to_the_model)

    given_to_the_model.clear()
    _forget_answers()
    text = {
        "year": "2026",
        "earned_income": "27500",
        "people": [{"kind": "adult", "age": "30"}, {"kind": "child", "age": "4"}],
        **{field: str(value) for field, value in WINDOW.items()},
    }
    assert post(route, REQUESTS[route] | text) == expected
    assert given_to_the_model == numbers

    given_to_the_model.clear()
    _forget_answers()
    _give_the_adult_this_age(monkeypatch, "30")
    assert post(route, REQUESTS[route]) == expected
    assert given_to_the_model == numbers


@pytest.mark.parametrize("route", ["calculate", "series", "households"])
@pytest.mark.parametrize("text", OTHER_TEXT)
def test_other_text_is_refused_before_the_model(
    post, given_to_the_model, monkeypatch, route, text
):
    _give_the_adult_this_age(monkeypatch, text)
    assert post(route, HOUSEHOLD) == (
        400,
        {
            "error": "Value at `people/adult_1/age/2026` must be a number, "
            "but it is text."
        },
    )
    assert given_to_the_model == []


@pytest.mark.parametrize("route", ["calculate", "series", "households"])
@pytest.mark.parametrize(
    ("change", "message"),
    [
        *(
            ({"rent_annual": text}, "rent_annual must be a number")
            for text in OTHER_TEXT
            if text
        ),
        *(
            (
                {"people": [{"kind": "adult", "age": text}]},
                "age must be a whole number",
            )
            for text in OTHER_TEXT
        ),
        (
            {"people": [{"kind": "adult", "age": 30, "earned_income": "abc"}]},
            "earned_income must be a number",
        ),
        ({"year": "abc"}, "year must be a whole number"),
        ({"people": "12"}, "people must be a list"),
        ({"selected_programs": "abc"}, "selected_programs must be a list"),
    ],
)
def test_the_message_names_the_input(post, given_to_the_model, route, change, message):
    assert post(route, HOUSEHOLD | change) == (400, {"error": message})
    assert given_to_the_model == []


@pytest.mark.parametrize("text", OTHER_TEXT)
@pytest.mark.parametrize("field", WINDOW)
def test_a_series_window_of_other_text_is_refused(
    post, given_to_the_model, field, text
):
    assert post("series", HOUSEHOLD | WINDOW | {field: text}) == (
        400,
        {"error": f"{field} must be a whole number"},
    )
    assert given_to_the_model == []


def test_a_blank_amount_is_still_zero():
    blank = calculator.household_input_from_dict(HOUSEHOLD | {"rent_annual": ""})
    assert blank == calculator.household_input_from_dict(HOUSEHOLD)


@pytest.mark.parametrize("route", ["calculate", "series"])
@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"state": "abc"}, "Unsupported state code: abc"),
        ({"earned_income": -3}, "earned_income must be non-negative"),
        ({"people": []}, "At least one household member is required"),
    ],
)
def test_the_apps_own_errors_are_unchanged(
    post, given_to_the_model, route, change, message
):
    assert post(route, HOUSEHOLD | change) == (
        500,
        {"error": f"Calculation failed: {message}"},
    )
    assert given_to_the_model == []
