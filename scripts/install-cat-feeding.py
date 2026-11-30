#!/usr/bin/env python3
"""Install EnergyDeck's cat feeding write Flows and optionally enable its reminder."""
import argparse
import json
import os
from pathlib import Path
import urllib.request

from homey_discover import HomeyClient, load_env, values

SCRIPT_NAME = "EnergyDeck Cat Feeding"
SCRIPT_API = "/api/app/com.athom.homeyscript/script"
FLOW_API = "/api/manager/flow/flow"
SCRIPT_URI = "homey:app:com.athom.homeyscript"
REMINDER = "EnergyDeck - Katten voeren om 20:00"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recipient", required=True, help="Homey user's exact name or unique first name")
    parser.add_argument("--enable-reminder", action="store_true", help="Enable only after clients use Homey")
    options = parser.parse_args()
    load_env()
    client = HomeyClient(os.environ["HOMEY_ADDRESS"].rstrip("/"), os.environ["HOMEY_TOKEN"])

    def write(method, path, payload):
        request = urllib.request.Request(client.address + path, method=method,
            data=json.dumps(payload).encode(), headers={"Authorization": "Bearer " + client.token,
                "Content-Type": "application/json", "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=15, context=client.ssl_context) as response:
            raw = response.read()
            return json.loads(raw) if raw else None

    def find(rows, predicate):
        found = [item for item in values(rows) if isinstance(item, dict) and predicate(item)]
        if len(found) > 1:
            raise RuntimeError("Ambiguous Homey object")
        return found[0] if found else None

    variable = find(client.get("/api/manager/logic/variable"),
                    lambda item: item.get("name") == SCRIPT_NAME and item.get("type") == "string")
    user = find(client.get("/api/manager/users/user"),
                lambda item: item.get("name") == options.recipient or
                item.get("name", "").split()[:1] == [options.recipient])
    if not variable or not user:
        raise RuntimeError("The cat feeding text variable and one Homey recipient must already exist")
    code = (Path(__file__).resolve().parents[1] / "homeyscript/energydeck-cat-feeding.js").read_text()
    script = find(client.get(SCRIPT_API), lambda item: item.get("name") == SCRIPT_NAME)
    if not script:
        script = write("POST", SCRIPT_API, {"name": SCRIPT_NAME, "code": code})
    script_path = SCRIPT_API + "/" + script["id"]
    live = client.get(script_path)
    if live.get("code") != code or live.get("version") != 2:
        raise RuntimeError("Installed cat feeding script differs from the repository source")
    preview = write("POST", script_path + "/run", {"args": []})
    if not preview.get("success") or "fedToday" not in preview.get("returns", {}):
        raise RuntimeError("HomeyScript preview failed")
    print("Preview:", json.dumps(preview["returns"]))

    def card(uri, name, **args):
        return {"id": uri + ":" + name, "uri": uri, "args": args}

    def script_card(command):
        return card(SCRIPT_URI, "runWithArg", script={"id": script["id"], "name": SCRIPT_NAME},
                    argument=command)

    current = client.get(FLOW_API)

    def install(name, trigger, conditions, actions, enabled):
        # Homey adds group metadata to the AND and THEN cards on save.
        definition = dict(name=name, trigger=trigger, enabled=enabled,
            conditions=[dict(item, group="group1") for item in conditions],
            actions=[dict(item, group="then") for item in actions])
        flow = find(current, lambda item: item.get("name") == name)
        if flow:
            saved = client.get(FLOW_API + "/" + flow["id"])
            if any(saved.get(k) != definition[k] for k in ("trigger", "conditions", "actions")):
                raise RuntimeError("Existing Flow differs from expected content: " + name)
            if saved.get("enabled") != enabled:
                write("PUT", FLOW_API + "/" + flow["id"], definition)
        else:
            flow = write("POST", FLOW_API, definition)
        saved = client.get(FLOW_API + "/" + flow["id"])
        if saved.get("broken") or any(saved.get(key) != expected for key, expected in definition.items()):
            raise RuntimeError("Flow configuration was not confirmed: " + name)
        return saved["id"]

    print("HOMEY_CAT_FEEDING_VARIABLE_ID=" + variable["id"])
    programmatic = card("homey:manager:flow", "programmatic_trigger")
    for suffix, name, command in [("LIEKE", "Lieke", "Lieke"), ("SAAR", "Saar", "Saar"), ("FED", "Afvinken", "feed")]:
        flow_id = install("EnergyDeck - Katten voeren - " + name, programmatic, [], [script_card(command)], True)
        print(f"HOMEY_CAT_FEEDING_{suffix}_FLOW_ID={flow_id}")
    reminder_id = install(REMINDER, card("homey:manager:cron", "time_exactly", time="20:00"),
        [script_card("remind")],
        [card("homey:manager:mobile", "push_text", user={"id": user["id"], "name": user["name"]},
              text="De kattenvoerbeurt staat om 20:00 nog open.")], options.enable_reminder)
    print(f"Reminder: {'enabled' if options.enable_reminder else 'disabled'} ({reminder_id})")


if __name__ == "__main__":
    main()
