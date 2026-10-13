"""Hardware finish (iPhone color) tests: lockdown keys -> header chip.

Backend resolves lockdownd color keys to (name, hex); the header shows a
chip + subtle tint only when a hex is known, otherwise today's header.
"""
import os
import re

os.environ["FREETUNES_MOCK"] = "1"

from app.services.device_colors import normalize_hex_color, resolve_device_color
from app.services.devices import DeviceService, FakeRunner

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "frontend", "src")
HEADER = os.path.join(SRC, "components", "DeviceHeader.tsx")
CSS = os.path.join(SRC, "apple.css")
API = os.path.join(SRC, "api.ts")


def _read(path: str) -> str:
    with open(path) as f:
        return f.read()


def _runner_with_colors(colors: dict[str, str], product_type: str = "iPhone11,8") -> FakeRunner:
    outputs = {
        ("idevice_id", "-l"): (0, "UDID-1\n", ""),
        ("idevicepair", "validate"): (0, "SUCCESS\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "DeviceName"): (0, "Phone\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "ProductVersion"): (0, "26.0.1\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "ProductType"): (0, product_type + "\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "ModelNumber"): (0, "MLPF3\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "SerialNumber"): (0, "SER123\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-k", "BuildVersion"): (0, "23A355\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-q", "com.apple.disk_usage"): (
            0, "TotalDiskCapacity: 128000000000\nTotalDataAvailable: 107542908928\n", ""),
        ("ideviceinfo", "-u", "UDID-1", "-q", "com.apple.mobile.battery"): (
            0, "BatteryCurrentCapacity: 52\nBatteryIsCharging: true\n", ""),
        ("afcclient", "-u", "UDID-1"): (1, "", "locked"),
    }
    for key, value in colors.items():
        outputs[("ideviceinfo", "-u", "UDID-1", "-k", key)] = (0, value + "\n", "")
    return FakeRunner(outputs)


# ---- Normalization ----

def test_hex_passthrough():
    assert normalize_hex_color("#3b3b3c") == "#3b3b3c"
    assert normalize_hex_color("#ABC") == "#aabbcc"


def test_named_color():
    assert normalize_hex_color("black") == "#1d1d1f"
    assert normalize_hex_color("Midnight") == "#1e2a38"


def test_rgb_integer():
    assert normalize_hex_color("16711680") == "#ff0000"
    assert normalize_hex_color("0x00FF00") == "#00ff00"


def test_small_int_is_not_rgb():
    # Per-model color ids (1..9) would render near-black — never guess.
    assert normalize_hex_color("1") == ""
    assert normalize_hex_color("8") == ""


# ---- Resolution ----

def test_enclosure_rgb_wins_without_table():
    name, hexval = resolve_device_color("iPhone99,9", enclosure_rgb="11223344")
    assert hexval == "#ab4130"


def test_enclosure_rgb_exact():
    name, hexval = resolve_device_color("iPhone14,5", enclosure_rgb="16711680")
    assert hexval == "#ff0000"


def test_xr_coral_via_table():
    name, hexval = resolve_device_color("iPhone11,8", enclosure="8")
    assert name == "Coral"
    assert hexval == "#ff7f6b"


def test_iphone13_midnight_via_table():
    # Live unit: iPhone14,5 (iPhone 13) Midnight, MLPF3, reports id 1.
    name, hexval = resolve_device_color("iPhone14,5", front="1", enclosure="1")
    assert name == "Midnight"
    assert hexval == "#1e2a38"


def test_unknown_combo_hides():
    assert resolve_device_color("iPhone99,9", enclosure="8") == ("", "")
    assert resolve_device_color("", "", "", "", "") == ("", "")


# ---- Older iOS: a name beats the front-bezel RGB ----

def test_iphone4_black_name_beats_front_rgb():
    # Live iPhone 4 (iPhone3,2, iOS 7.1.2, MD128): DeviceColor is the real
    # finish, DeviceEnclosureColor is the literal "unknown", and
    # DeviceRGBColor is 3881788 = 0x3b3b3c — a generic bezel gray that
    # would otherwise show as an unnamed "space gray" chip.
    name, hexval = resolve_device_color(
        "iPhone3,2", front="black", enclosure="unknown", rgb="3881788")
    assert name == "Black"
    assert hexval == "#1d1d1f"


def test_iphone4_white_name_beats_front_rgb():
    # Same unit in white: still a name, never the bezel RGB.
    assert resolve_device_color(
        "iPhone3,1", front="white", enclosure="unknown", rgb="3881788") == (
        "White", "#f5f5f7")


def test_front_rgb_still_resolves_without_a_name():
    # Nothing names the finish, so the bezel RGB is all we have: keep it,
    # just without inventing a name for it.
    assert resolve_device_color("iPhone3,2", rgb="3881788") == ("", "#3b3b3c")


def test_enclosure_rgb_still_beats_a_name():
    # Exact back/frame RGB outranks a name — the RGB is the real colour.
    assert resolve_device_color(
        "iPhone3,2", front="black", enclosure_rgb="16711680") == ("", "#ff0000")


def test_enclosure_id_beats_a_front_name():
    # Mixed pair: the enclosure id is the more specific signal.
    assert resolve_device_color(
        "iPhone11,8", front="black", enclosure="8") == ("Coral", "#ff7f6b")


def test_named_case_and_prefix_labels():
    # lockdown names arrive lowercase/parenthesized; the chip still shows
    # the marketing casing.
    assert resolve_device_color("iPhone3,2", front="Midnight") == (
        "Midnight", "#1e2a38")
    assert resolve_device_color("iPhone3,2", front="(PRODUCT)RED") == (
        "(Product)Red", "#c8102e")
    assert resolve_device_color("iPhone3,2", front="product red") == (
        "(PRODUCT)RED", "#c8102e")


def test_placeholder_strings_are_not_names():
    # "unknown" / "none" are what unreadable keys report; they must not
    # resolve to a swatch.
    assert resolve_device_color("iPhone3,2", front="unknown") == ("", "")
    assert resolve_device_color("iPhone3,2", front="none") == ("", "")


# ---- Service wiring ----

def test_list_devices_exposes_color():
    runner = _runner_with_colors({
        "DeviceColor": "1",
        "DeviceEnclosureColor": "8",
    })
    (d,) = DeviceService(runner=runner, available=True).list_devices()
    assert d.product_type == "iPhone11,8"
    assert d.device_color == "Coral"
    assert d.device_color_hex == "#ff7f6b"


def test_missing_keys_hide_gracefully():
    runner = _runner_with_colors({})
    (d,) = DeviceService(runner=runner, available=True).list_devices()
    assert d.device_color == ""
    assert d.device_color_hex == ""


def test_iphone4_locks_in_a_named_finish():
    # The keys an iOS 7 iPhone 4 actually reports, through the service.
    runner = _runner_with_colors({
        "DeviceColor": "black",
        "DeviceEnclosureColor": "unknown",
        "DeviceRGBColor": "3881788",
    }, product_type="iPhone3,2")
    (d,) = DeviceService(runner=runner, available=True).list_devices()
    assert d.model_id == "iphone-4"
    assert d.device_color == "Black"
    assert d.device_color_hex == "#1d1d1f"


def test_api_contract_carries_color():
    from fastapi.testclient import TestClient

    import app.services.devices as devices_mod
    from app.main import create_app

    svc = DeviceService(runner=_runner_with_colors({
        "DeviceColor": "1",
        "DeviceEnclosureColor": "8",
    }), available=True)
    devices_mod._service = svc
    try:
        client = TestClient(create_app())
        (d,) = client.get("/devices").json()
        assert d["device_color"] == "Coral"
        assert d["device_color_hex"] == "#ff7f6b"
    finally:
        devices_mod._service = None


# ---- Frontend contract ----

def test_header_renders_color_chip_and_tint():
    header = _read(HEADER)
    assert "device_color_hex" in header, "header must read the live finish hex"
    assert "is-color" in header, "finish needs its own chip"
    assert "ft-color-dot" in header, "chip needs a color dot"
    assert "--device-color" in header, "header tints via a CSS variable"
    assert "data-color" in header, "tint must be scoped so unknown colors change nothing"


def test_header_validates_hex_before_css():
    header = _read(HEADER)
    assert re.search(r"#\[0-9a-f\]", header, re.IGNORECASE), \
        "raw lockdown strings must be validated before becoming CSS"


def test_header_css_has_finish_styles():
    css = _read(CSS)
    assert ".ft-chip.is-color" in css
    assert ".ft-color-dot" in css
    assert ".ft-header[data-color]" in css


def test_iphone4_chip_skips_the_finish_ring():
    # The iPhone 4 render is a near-square slab: a ring drawn on the chip's
    # 9px radius would float past its corners, so that one chip keeps the
    # plain glass shadow. The rule needs the model id on the chip itself.
    css = _read(CSS)
    opt_out = re.search(
        r"\.ft-device\[data-model='iphone-4'\][^{]*\{([^}]*)\}", css)
    assert opt_out, "no rule scoping the finish ring away from the iPhone 4 chip"
    assert "box-shadow: var(--glass-shadow)" in opt_out.group(1), \
        "the iPhone 4 chip must fall back to the plain glass shadow"
    assert "1.5px" not in opt_out.group(1), "the ring must be gone, not kept"
    assert re.search(r"data-trust=\{trust\}\s*\n\s*data-model=", _read(HEADER)), \
        "the chip needs its model id (next to data-trust, same element) to scope that"


def test_api_types_carry_color():
    api = _read(API)
    assert "device_color" in api and "device_color_hex" in api
