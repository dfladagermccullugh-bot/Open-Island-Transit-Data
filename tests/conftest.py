import pytest


def pytest_addoption(parser):
    parser.addoption(
        "--update-golden",
        action="store_true",
        help="rewrite tests/golden/ from the current code instead of comparing with it",
    )


@pytest.fixture
def update_golden(request):
    return request.config.getoption("--update-golden")


# Property tests (tests/properties) run under one of two Hypothesis profiles,
# chosen with HYPOTHESIS_PROFILE: "ci" (the default) tries a fixed set of
# examples, the same every run, so a CI result never depends on luck; "deep"
# tries fifty times as many, at random, in the weekly deep-tests workflow.
try:
    from hypothesis import HealthCheck, settings
except ImportError:  # the light gate's environment has no Hypothesis
    pass
else:
    import os

    settings.register_profile(
        "ci",
        derandomize=True,
        max_examples=100,
        deadline=None,
        suppress_health_check=[HealthCheck.too_slow],
        print_blob=True,
    )
    settings.register_profile(
        "deep",
        max_examples=5000,
        deadline=None,
        suppress_health_check=[HealthCheck.too_slow],
        print_blob=True,
    )
    settings.load_profile(os.environ.get("HYPOTHESIS_PROFILE", "ci"))
