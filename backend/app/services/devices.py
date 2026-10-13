"""Real device discovery via libimobiledevice CLI (usbmuxd/lockdown).

Falls back to an empty list when tools are missing (CI) or when
FREETUNES_MOCK=1. The runner is injectable for tests.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass, field

from ..models import Device
from .battery import ChargeEstimator
from .device_colors import resolve_device_color

#: ProductType (e.g. iPhone14,5) -> freetunes model catalog id (devices.ts).
#: Unknown future hardware falls back to iphone-15 (generic island art).
PRODUCT_MODEL: dict[str, str] = {
    # Home button, 3.5" Retina era
    "iPhone3,1": "iphone-4",  # 4 (GSM)
    "iPhone3,2": "iphone-4",  # 4 (GSM rev A)
    "iPhone3,3": "iphone-4",  # 4 (CDMA)
    "iPhone4,1": "iphone-4",  # 4S -> closest art
    # Notch + Lightning, iPhone 11 family (own Wikimedia art)
    "iPhone12,1": "iphone-11",  # 11
    "iPhone12,3": "iphone-11-pro",  # 11 Pro
    "iPhone12,5": "iphone-11-pro-max",  # 11 Pro Max
    "iPhone12,8": "iphone-se",  # SE 2020 (home button)
    "iPhone13,1": "iphone-13",  # 12 mini
    "iPhone13,2": "iphone-13",  # 12
    "iPhone13,3": "iphone-13",  # 12 Pro
    "iPhone13,4": "iphone-13",  # 12 Pro Max
    "iPhone14,2": "iphone-13",  # 13 Pro
    "iPhone14,3": "iphone-13",  # 13 Pro Max
    "iPhone14,4": "iphone-se",  # 13 mini -> closest small art
    "iPhone14,5": "iphone-13",  # 13
    "iPhone14,6": "iphone-se",  # SE 2022 (home button)
    "iPhone14,7": "iphone-14",  # 14
    "iPhone14,8": "iphone-14",  # 14 Plus
    "iPhone15,2": "iphone-15",  # 14 Pro
    "iPhone15,3": "iphone-15",  # 14 Pro Max
    # Dynamic Island + USB-C
    "iPhone15,4": "iphone-15",  # 15
    "iPhone15,5": "iphone-15",  # 15 Plus
    "iPhone16,1": "iphone-16-pro",  # 15 Pro
    "iPhone16,2": "iphone-16-pro",  # 15 Pro Max
    "iPhone17,1": "iphone-16-pro",  # 16 Pro
    "iPhone17,2": "iphone-16-pro",  # 16 Pro Max
    "iPhone17,3": "iphone-15",  # 16
    "iPhone17,4": "iphone-15",  # 16 Plus
    "iPhone17,5": "iphone-16-pro",  # 16e -> pro art
}

DEFAULT_MODEL = "iphone-15"


def parse_udids(output: str) -> list[str]:
    return [line.strip() for line in output.splitlines() if line.strip()]


#: MCC → (country, ISO alpha-2) for the Country row + flag emoji.
#: Source: ITU E.212 via Wikipedia's MCC table + mcc-mnc.org (read 2026-09);
#: shared MCCs resolve to their dominant use (overrides at the end of the
#: literal). Unknown MCCs render raw ("MCC 310") instead of a wrong country.
MCC_COUNTRY: dict[str, tuple[str, str]] = {
    "202": ("Greece", "GR"),
    "204": ("Netherlands", "NL"),
    "206": ("Belgium", "BE"),
    "208": ("France", "FR"),
    "212": ("Monaco", "MC"),
    "213": ("Andorra", "AD"),
    "214": ("Spain", "ES"),
    "216": ("Hungary", "HU"),
    "218": ("Bosnia and Herzegovina", "BA"),
    "219": ("Croatia", "HR"),
    "220": ("Serbia", "RS"),
    "222": ("Italy", "IT"),
    "226": ("Romania", "RO"),
    "228": ("Switzerland", "CH"),
    "230": ("Czech Republic", "CZ"),
    "231": ("Slovakia", "SK"),
    "232": ("Austria", "AT"),
    "234": ("United Kingdom", "GB"),
    "235": ("United Kingdom", "GB"),
    "238": ("Denmark", "DK"),
    "240": ("Sweden", "SE"),
    "242": ("Norway", "NO"),
    "244": ("Finland", "FI"),
    "246": ("Lithuania", "LT"),
    "247": ("Latvia", "LV"),
    "248": ("Estonia", "EE"),
    "250": ("Russian Federation", "RU"),
    "255": ("Ukraine", "UA"),
    "257": ("Belarus", "BY"),
    "259": ("Moldova", "MD"),
    "260": ("Poland", "PL"),
    "262": ("Germany", "DE"),
    "266": ("Gibraltar", "GI"),
    "268": ("Portugal", "PT"),
    "270": ("Luxembourg", "LU"),
    "272": ("Ireland", "IE"),
    "274": ("Iceland", "IS"),
    "276": ("Albania", "AL"),
    "278": ("Malta", "MT"),
    "280": ("Cyprus", "CY"),
    "282": ("Georgia", "GE"),
    "283": ("Armenia", "AM"),
    "284": ("Bulgaria", "BG"),
    "286": ("Turkey", "TR"),
    "288": ("Faroe Islands", "FO"),
    "290": ("Greenland", "GL"),
    "292": ("San Marino", "SM"),
    "293": ("Slovenia", "SI"),
    "294": ("North Macedonia", "MK"),
    "295": ("Liechtenstein", "LI"),
    "297": ("Montenegro", "ME"),
    "302": ("Canada", "CA"),
    "308": ("Saint Pierre and Miquelon", "PM"),
    "310": ("United States", "US"),
    "311": ("United States", "US"),
    "312": ("United States", "US"),
    "313": ("United States", "US"),
    "314": ("United States", "US"),
    "315": ("United States", "US"),
    "316": ("United States", "US"),
    "330": ("Puerto Rico", "PR"),
    "332": ("United States Virgin Islands", "VI"),
    "334": ("Mexico", "MX"),
    "338": ("Jamaica", "JM"),
    "340": ("Guadeloupe", "GP"),
    "342": ("Barbados", "BB"),
    "344": ("Antigua and Barbuda", "AG"),
    "346": ("Cayman Islands", "KY"),
    "348": ("British Virgin Islands", "VG"),
    "350": ("Bermuda", "BM"),
    "352": ("Grenada", "GD"),
    "354": ("Montserrat", "MS"),
    "356": ("Saint Kitts and Nevis", "KN"),
    "358": ("Saint Lucia", "LC"),
    "360": ("Saint Vincent and the Grenadines", "VC"),
    "362": ("Bonaire, Sint Eustatius and Saba", "BQ"),
    "363": ("Aruba", "AW"),
    "364": ("Bahamas", "BS"),
    "365": ("Anguilla", "AI"),
    "366": ("Dominica", "DM"),
    "368": ("Cuba", "CU"),
    "370": ("Dominican Republic", "DO"),
    "372": ("Haiti", "HT"),
    "374": ("Trinidad and Tobago", "TT"),
    "376": ("Turks and Caicos Islands", "TC"),
    "400": ("Azerbaijan", "AZ"),
    "401": ("Kazakhstan", "KZ"),
    "402": ("Bhutan", "BT"),
    "404": ("India", "IN"),
    "405": ("India", "IN"),
    "410": ("Pakistan", "PK"),
    "412": ("Afghanistan", "AF"),
    "413": ("Sri Lanka", "LK"),
    "414": ("Myanmar", "MM"),
    "415": ("Lebanon", "LB"),
    "416": ("Jordan", "JO"),
    "417": ("Syria", "SY"),
    "418": ("Iraq", "IQ"),
    "419": ("Kuwait", "KW"),
    "420": ("Saudi Arabia", "SA"),
    "421": ("Yemen", "YE"),
    "422": ("Oman", "OM"),
    "424": ("United Arab Emirates", "AE"),
    "425": ("Israel", "IL"),
    "426": ("Bahrain", "BH"),
    "427": ("Qatar", "QA"),
    "428": ("Mongolia", "MN"),
    "429": ("Nepal", "NP"),
    "430": ("United Arab Emirates", "AE"),
    "431": ("United Arab Emirates", "AE"),
    "432": ("Iran", "IR"),
    "434": ("Uzbekistan", "UZ"),
    "436": ("Tajikistan", "TJ"),
    "437": ("Kyrgyzstan", "KG"),
    "438": ("Turkmenistan", "TM"),
    "440": ("Japan", "JP"),
    "441": ("Japan", "JP"),
    "450": ("South Korea", "KR"),
    "452": ("Vietnam", "VN"),
    "454": ("Hong Kong", "HK"),
    "455": ("Macau", "MO"),
    "456": ("Cambodia", "KH"),
    "457": ("Laos", "LA"),
    "460": ("China", "CN"),
    "466": ("Taiwan", "TW"),
    "467": ("North Korea", "KP"),
    "470": ("Bangladesh", "BD"),
    "472": ("Maldives", "MV"),
    "502": ("Malaysia", "MY"),
    "505": ("Australia", "AU"),
    "510": ("Indonesia", "ID"),
    "514": ("East Timor", "TL"),
    "515": ("Philippines", "PH"),
    "520": ("Thailand", "TH"),
    "525": ("Singapore", "SG"),
    "528": ("Brunei", "BN"),
    "530": ("New Zealand", "NZ"),
    "536": ("Nauru", "NR"),
    "537": ("Papua New Guinea", "PG"),
    "539": ("Tonga", "TO"),
    "540": ("Solomon Islands", "SB"),
    "541": ("Vanuatu", "VU"),
    "542": ("Fiji", "FJ"),
    "543": ("Wallis and Futuna", "WF"),
    "544": ("American Samoa", "AS"),
    "545": ("Kiribati", "KI"),
    "546": ("New Caledonia", "NC"),
    "547": ("French Polynesia", "PF"),
    "548": ("Cook Islands", "CK"),
    "549": ("Samoa", "WS"),
    "550": ("Micronesia, Federated States of", "FM"),
    "551": ("Marshall Islands", "MH"),
    "552": ("Palau", "PW"),
    "553": ("Tuvalu", "TV"),
    "554": ("Tokelau", "TK"),
    "555": ("Niue", "NU"),
    "602": ("Egypt", "EG"),
    "603": ("Algeria", "DZ"),
    "604": ("Morocco", "MA"),
    "605": ("Tunisia", "TN"),
    "606": ("Libya", "LY"),
    "607": ("Gambia", "GM"),
    "608": ("Senegal", "SN"),
    "609": ("Mauritania", "MR"),
    "610": ("Mali", "ML"),
    "611": ("Guinea", "GN"),
    "612": ("Ivory Coast", "CI"),
    "613": ("Burkina Faso", "BF"),
    "614": ("Niger", "NE"),
    "615": ("Togo", "TG"),
    "616": ("Benin", "BJ"),
    "617": ("Mauritius", "MU"),
    "618": ("Liberia", "LR"),
    "619": ("Sierra Leone", "SL"),
    "620": ("Ghana", "GH"),
    "621": ("Nigeria", "NG"),
    "622": ("Chad", "TD"),
    "623": ("Central African Republic", "CF"),
    "624": ("Cameroon", "CM"),
    "625": ("Cape Verde", "CV"),
    "626": ("São Tomé and Príncipe", "ST"),
    "627": ("Equatorial Guinea", "GQ"),
    "628": ("Gabon", "GA"),
    "629": ("Congo", "CG"),
    "630": ("Democratic Republic of the Congo", "CD"),
    "631": ("Angola", "AO"),
    "632": ("Guinea-Bissau", "GW"),
    "633": ("Seychelles", "SC"),
    "634": ("Sudan", "SD"),
    "635": ("Rwanda", "RW"),
    "636": ("Ethiopia", "ET"),
    "637": ("Somalia", "SO"),
    "638": ("Djibouti", "DJ"),
    "639": ("Kenya", "KE"),
    "640": ("Tanzania", "TZ"),
    "641": ("Uganda", "UG"),
    "642": ("Burundi", "BI"),
    "643": ("Mozambique", "MZ"),
    "645": ("Zambia", "ZM"),
    "646": ("Madagascar", "MG"),
    "647": ("French Indian Ocean Territories", "RE"),
    "648": ("Zimbabwe", "ZW"),
    "649": ("Namibia", "NA"),
    "650": ("Malawi", "MW"),
    "651": ("Lesotho", "LS"),
    "652": ("Botswana", "BW"),
    "653": ("Swaziland", "SZ"),
    "654": ("Comoros", "KM"),
    "655": ("South Africa", "ZA"),
    "657": ("Eritrea", "ER"),
    "658": ("Saint Helena, Ascension and Tristan da Cunha", "SH"),
    "659": ("South Sudan", "SS"),
    "702": ("Belize", "BZ"),
    "704": ("Guatemala", "GT"),
    "706": ("El Salvador", "SV"),
    "708": ("Honduras", "HN"),
    "710": ("Nicaragua", "NI"),
    "712": ("Costa Rica", "CR"),
    "714": ("Panama", "PA"),
    "716": ("Peru", "PE"),
    "722": ("Argentina", "AR"),
    "724": ("Brazil", "BR"),
    "730": ("Chile", "CL"),
    "732": ("Colombia", "CO"),
    "734": ("Venezuela", "VE"),
    "736": ("Bolivia", "BO"),
    "738": ("Guyana", "GY"),
    "740": ("Ecuador", "EC"),
    "742": ("French Guiana", "GF"),
    "744": ("Paraguay", "PY"),
    "746": ("Suriname", "SR"),
    "748": ("Uruguay", "UY"),
    "750": ("Falkland Islands", "FK"),
    "995": ("British Indian Ocean Territory", "IO"),
}


def country_for_mcc(mcc: str) -> tuple[str, str]:
    """`(name, ISO alpha-2)` for a Mobile Country Code; `("", "")` when unknown."""
    return MCC_COUNTRY.get((mcc or "").strip(), ("", ""))

#: (MCC, MNC) → carrier display name, MNC zero-stripped ("01" → "1").
#: Verified against ITU E.212 / mcc-mnc.org; Ecuador seeded per user report
#: (740/01 is CONECEL, sold as Porta until the 2011 Claro rebrand — confirmed
#: by an on-device 740/01 read).
MCC_MNC_CARRIER = {
    ("740", "0"): "Movistar EC",
    ("740", "1"): "Claro EC (Porta)",
    ("740", "2"): "CNT EC",
    ("740", "3"): "Tuenti EC",
}

#: Carrier-bundle suffix → display name, matched case-insensitively.
#: EC suffixes per user report + ITU 740 assignments (best-effort: a wrong
#: guess simply never matches and the prettifier below takes over).
CARRIER_BUNDLE_NAMES = {
    "ATT_US": "AT&T",
    "PORTA_EC": "Claro EC (Porta)",
    "CLARO_EC": "Claro EC",
    "MOVISTAR_EC": "Movistar EC",
    "CNT_EC": "CNT EC",
    "TUENTI_EC": "Tuenti EC",
}

#: `CFBundleIdentifier: com.apple.ATT_US` per SIM slot in CarrierBundleInfoArray
#: (bare `com.apple.X` also accepted — same bundle, less context).
_CARRIER_BUNDLE_RE = re.compile(r"(?:CFBundleIdentifier:\s*)?com\.apple\.([A-Za-z0-9_-]+)")


def _prettify_bundle(suffix: str) -> str:
    """`VODAFONE_ES` → `Vodafone ES`; short tokens stay uppercase (`EC`)."""
    parts = [p for p in re.split(r"[_-]+", suffix.strip()) if p]
    return " ".join(p.upper() if len(p) <= 3 else p.capitalize() for p in parts)


def resolve_carrier(mcc: str, mnc: str, bundle_raw: str) -> str:
    """Carrier display name: (MCC, MNC) table first, carrier bundle as fallback.

    Up to two distinct bundle names are joined (dual SIM); "" when nothing
    usable was reported — the UI then shows an honest unknown.
    """
    mcc = (mcc or "").strip()
    mnc = (mnc or "").strip().lstrip("0") or "0"
    if mcc and (mcc, mnc) in MCC_MNC_CARRIER:
        return MCC_MNC_CARRIER[(mcc, mnc)]
    names: list[str] = []
    for suffix in dict.fromkeys(_CARRIER_BUNDLE_RE.findall(bundle_raw or "")):
        name = (CARRIER_BUNDLE_NAMES.get(suffix.upper())
                or _prettify_bundle(suffix))
        if name and name not in names:
            names.append(name)
    return " + ".join(names[:2])


def _parse_battery_entry(text: str) -> tuple[int, int, int] | None:
    """`(raw_max_mah, design_mah, cycles)` or None when unusable.

    Prefers a real plist parse; falls back to loose integer scans for
    truncated output. Cycles default to -1 (unknown) — only capacities
    gate the result.
    """
    raw_max = design = -1
    cycles = -1
    try:
        import plistlib
        data = plistlib.loads(text.encode("utf-8", "replace"))
    except Exception:
        data = None
    if isinstance(data, dict):
        try:
            raw_max = int(data.get("AppleRawMaxCapacity", -1))
            design = int(data.get("DesignCapacity", -1))
            cycles = int(data.get("CycleCount", -1))
        except (TypeError, ValueError):
            raw_max = design = -1
    if raw_max <= 0 or design <= 0:
        def _grab(key: str) -> int:
            m = re.search(re.escape(key) + r"</key>\s*<integer>(\d+)</integer>", text)
            if m:
                return int(m.group(1))
            m = re.search(re.escape(key) + r"\D{0,40}?(\d+)", text)
            return int(m.group(1)) if m else -1
        raw_max = _grab("AppleRawMaxCapacity")
        design = _grab("DesignCapacity")
        loose_cycles = _grab("CycleCount")
        if loose_cycles >= 0:
            cycles = loose_cycles
    if raw_max <= 0 or design <= 0:
        return None
    return (raw_max, design, cycles if cycles >= 0 else -1)


@dataclass
class Completed:
    returncode: int = 0
    stdout: str = ""
    stderr: str = ""


class SubprocessRunner:
    def run(self, *args: str, timeout: int = 15,
            stdin: str | None = None) -> Completed:
        try:
            p = subprocess.run(list(args), capture_output=True, text=True,
                               timeout=timeout,
                               input=stdin if stdin is not None else None)
            return Completed(p.returncode, p.stdout, p.stderr)
        except subprocess.TimeoutExpired as e:
            # Streaming tools (idevicesyslog) never exit on their own: the
            # timeout *is* the stop condition, so the partial output captured
            # so far is the result, not an error. Decode bytes defensively —
            # e.stdout may be bytes when text=True races the kill. Report
            # success only when something was actually captured, so hung
            # one-shot commands (pair, afcclient) still read as failures.
            out = e.stdout or ""
            err = e.stderr or ""
            if isinstance(out, bytes):
                out = out.decode(errors="replace")
            if isinstance(err, bytes):
                err = err.decode(errors="replace")
            return Completed(0 if out.strip() else 1, out, err)
        except OSError as e:
            return Completed(1, "", str(e))


class FakeRunner:
    """Test double keyed by exact argv tuple (stdin is accepted, not keyed)."""

    def __init__(self, outputs: dict[tuple[str, ...], tuple[int, str, str]]) -> None:
        self.outputs = dict(outputs)

    def run(self, *args: str, timeout: int = 15,
            stdin: str | None = None) -> Completed:
        code, out, err = self.outputs.get(tuple(args), (1, "", "no stub"))
        return Completed(code, out, err)


@dataclass
class DeviceService:
    runner: SubprocessRunner | FakeRunner = field(
        default_factory=SubprocessRunner)
    available: bool | None = None
    #: Seconds a listing stays valid. The UI polls every 5 s; without this a
    #: sleeping phone would collect one hung probe per poll.
    cache_ttl_seconds: float = 20.0
    _cached: tuple[float, list] | None = field(default=None, repr=False)
    #: Serializes full probes: a hard reload fires /devices + /diagnostics/*
    #: at once and each calls list_devices(); without this they all probe
    #: usbmuxd/lockdown concurrently and contend.
    _lock: threading.RLock = field(default_factory=threading.RLock,
                                   repr=False, compare=False)

    def __post_init__(self) -> None:
        if self.available is None:
            self.available = shutil.which("idevice_id") is not None
        lock = getattr(self, "_lock", None)
        if lock is None or not (hasattr(lock, "acquire") and hasattr(lock, "release")):
            # Instances built before this field existed (or test doubles)
            # may carry no lock — always ensure a real one.
            self._lock = threading.RLock()

    def _key(self, udid: str, key: str) -> str:
        r = self.runner.run("ideviceinfo", "-u", udid, "-k", key)
        if r.returncode != 0:
            return ""
        return r.stdout.strip()

    def _domain(self, udid: str, domain: str) -> dict[str, str]:
        r = self.runner.run("ideviceinfo", "-u", udid, "-q", domain)
        out: dict[str, str] = {}
        if r.returncode != 0:
            return out
        for line in r.stdout.splitlines():
            if ": " in line:
                k, v = line.split(": ", 1)
                out[k.strip()] = v.strip()
        return out

    @staticmethod
    def _int(value: str, default: int = 0) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return default

    def is_trusted(self, udid: str) -> bool:
        r = self.runner.run("idevicepair", "validate", "-u", udid)
        if r.returncode == 0:
            return True
        # Older CLI validates the default device without -u; retry that way.
        r2 = self.runner.run("idevicepair", "validate")
        return r2.returncode == 0

    def pair(self, udid: str) -> dict:
        """Trigger the iOS 'Trust This Computer?' prompt via `idevicepair pair`.

        iOS shows the dialog itself — no software can show or bypass it.
        This call blocks (up to ~90 s) while the user taps Trust on the
        phone and enters the device passcode. Returns ok + fresh trust state.
        """
        if not self.available:
            return {"ok": False, "udid": udid, "trusted": False,
                    "message": "Pairing tool unavailable (mock mode or idevicepair missing)."}
        r = self.runner.run("idevicepair", "pair", "-u", udid, timeout=90)
        if r.returncode != 0:
            r = self.runner.run("idevicepair", "pair", timeout=90)
        self._cached = None  # re-probe trust on next listing
        trusted = self.is_trusted(udid) if r.returncode == 0 else False
        if r.returncode == 0 and trusted:
            return {"ok": True, "udid": udid, "trusted": True,
                    "message": "Paired — this computer is now trusted."}
        detail = ((r.stdout or "") + " " + (r.stderr or "")).strip()[-500:]
        return {"ok": False, "udid": udid, "trusted": trusted,
                "message": ("Pairing did not complete. Unlock the iPhone, tap Trust, "
                            "enter its passcode, then try again." + (f" ({detail})" if detail else ""))}

    def list_devices(self) -> list[Device]:
        if not self.available:
            return []
        now = time.monotonic()
        if self._cached is not None and now - self._cached[0] < self.cache_ttl_seconds:
            return self._cached[1]
        with self._lock:
            now = time.monotonic()
            if self._cached is not None and now - self._cached[0] < self.cache_ttl_seconds:
                return self._cached[1]
            devices = self._list_uncached()
            self._cached = (time.monotonic(), devices)
            return devices

    def _list_uncached(self) -> list[Device]:
        r = self.runner.run("idevice_id", "-l")
        if r.returncode != 0:
            return []
        devices: list[Device] = []
        for udid in parse_udids(r.stdout):
            name = self._key(udid, "DeviceName") or "iPhone"
            ios = self._key(udid, "ProductVersion") or "unknown"
            product = self._key(udid, "ProductType")
            try:
                extras = self._extras(udid, product)
            except Exception:
                extras = {}
            devices.append(Device(
                udid=udid,
                name=name,
                ios_version=ios,
                trusted=self.is_trusted(udid),
                product_type=product,
                model_id=PRODUCT_MODEL.get(product, DEFAULT_MODEL),
                **extras,
            ))
            if devices[-1].trusted and devices[-1].battery_pct >= 0:
                devices[-1].battery_eta_min = _estimator.record(
                    udid, devices[-1].battery_pct,
                    devices[-1].battery_charging, time.monotonic())
        return devices

    def _extras(self, udid: str, product: str = "") -> dict:
        disk = self._domain(udid, "com.apple.disk_usage")
        batt = self._domain(udid, "com.apple.mobile.battery")
        afc = self._afc_info(udid)
        # Since iOS 17 lockdown TotalDataAvailable overshoots what Settings
        # shows (upstream libimobiledevice#1572). AFC FSFreeBytes matches
        # Settings; fall back to the lockdown value when AFC is unreachable.
        afc_free = self._int(afc.get("FSFreeBytes", ""), -1)
        # Hardware finish: four cheap root-key probes (cached 20 s with the
        # rest of the listing). Missing keys (untrusted/old iOS) resolve to
        # ("", "") and the header hides the chip — never a wrong guess.
        color_name, color_hex = resolve_device_color(
            product,
            self._key(udid, "DeviceColor"),
            self._key(udid, "DeviceEnclosureColor"),
            self._key(udid, "DeviceRGBColor"),
            self._key(udid, "DeviceEnclosureRGBColor"),
        )
        # Registered network: MCC/MNC name the country + carrier (ITU E.212),
        # not the subscriber. Empty on locked/untrusted phones.
        mcc = self._key(udid, "MobileSubscriberCountryCode")
        mnc_raw = self._key(udid, "MobileSubscriberNetworkCode")
        cc_name, cc_iso = country_for_mcc(mcc)
        return {
            "model_number": self._key(udid, "ModelNumber"),
            "serial": self._key(udid, "SerialNumber"),
            "hardware": self._key(udid, "HardwareModel"),
            "build": self._key(udid, "BuildVersion"),
            "storage_total": self._int(disk.get("TotalDiskCapacity", "0")),
            "storage_available": (afc_free if afc_free >= 0
                                  else self._int(disk.get("TotalDataAvailable", "0"))),
            "battery_pct": self._int(batt.get("BatteryCurrentCapacity", "-1"), -1),
            "battery_charging": batt.get("BatteryIsCharging", "").lower() == "true",
            "device_color": color_name,
            "device_color_hex": color_hex,
            # SIM identity: documented lockdown root keys (untrusted/locked or
            # newer iOS leave some empty — the UI shows them only when present).
            "sim_status": self._key(udid, "SIMStatus"),
            "sim_tray": self._key(udid, "SIMTrayStatus"),
            "carrier": resolve_carrier(mcc, mnc_raw,
                                       self._key(udid, "CarrierBundleInfoArray")),
            "mcc": mcc,
            "mnc": mnc_raw,
            "country": cc_name,
            "country_iso": cc_iso,
            "iccid": self._key(udid, "IntegratedCircuitCardIdentity"),
            "imei": self._key(udid, "InternationalMobileEquipmentIdentity"),
            "imei2": self._key(udid, "InternationalMobileEquipmentIdentity2"),
            "imsi": self._key(udid, "InternationalMobileSubscriberIdentity"),
            "phone_number": self._key(udid, "PhoneNumber"),
            **self._battery_health(udid),
        }

    def _battery_health(self, udid: str) -> dict:
        """Battery health via `idevicediagnostics ioregentry`.

        `AppleSmartBattery` carries AppleRawMaxCapacity + DesignCapacity +
        CycleCount; iPhone 7 and below use `AppleARMPMUCharger` instead.
        Anything missing/unparseable degrades to -1s (unknown), never a guess.
        """
        unknown = {"battery_health_pct": -1, "battery_cycle_count": -1,
                   "battery_max_mah": -1, "battery_design_mah": -1}
        for entry in ("AppleSmartBattery", "AppleARMPMUCharger"):
            r = self.runner.run("idevicediagnostics", "-u", udid,
                                "ioregentry", entry, timeout=10)
            if r.returncode != 0 or not (r.stdout or "").strip():
                continue
            parsed = _parse_battery_entry(r.stdout)
            if parsed is None:
                continue
            raw_max, design, cycles = parsed
            return {"battery_health_pct": min(100, round(100 * raw_max / design)),
                    "battery_cycle_count": cycles,
                    "battery_max_mah": raw_max,
                    "battery_design_mah": design}
        return unknown

    def _afc_info(self, udid: str) -> dict[str, str]:
        """Parse `afcclient devinfo` (`"FSFreeBytes": 123, ...`).

        The explicit `quit` is load-bearing: afcclient idles on stdin EOF
        instead of exiting, leaking one hung process per call that wedges
        later probes. Short timeout keeps the lockdown fallback fast.
        """
        r = self.runner.run("afcclient", "-u", udid, stdin="devinfo\nquit\n", timeout=8)
        if r.returncode != 0:
            return {}
        return dict(re.findall(r'"([A-Za-z]+)"\s*:\s*(\d+)', r.stdout))


_service: DeviceService | None = None

#: Process-wide charge sampler: every /devices poll feeds it one sample per
#: phone, so the ETA sharpens the longer the UI stays open.
_estimator = ChargeEstimator()


def get_service() -> DeviceService:
    """Process-wide service; mock mode forces tools-unavailable."""
    global _service
    if _service is None:
        mock = os.environ.get("FREETUNES_MOCK", "0") == "1"
        _service = DeviceService(available=False) if mock else DeviceService()
    return _service
