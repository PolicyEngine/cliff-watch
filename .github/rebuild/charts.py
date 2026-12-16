"""Build the sample charts for the states in $STATES only, with scripts.build_sample_charts."""
import os

import scripts.build_sample_charts as builder

STATES = set(os.environ["STATES"].split())
all_requests = builder.browser_requests


def some_requests(*args):
    return {state: requests for state, requests in all_requests(*args).items() if state in STATES}


builder.browser_requests = some_requests
builder.generate(builder.FRONTEND / "public/sample-charts")
