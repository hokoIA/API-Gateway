import json
import os
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import boto3

secrets = boto3.client("secretsmanager")


def _secret_value():
    response = secrets.get_secret_value(SecretId=os.environ["INTERNAL_SECRET_ARN"])
    raw = response.get("SecretString") or ""
    try:
        parsed = json.loads(raw)
        return str(parsed.get("shared_secret") or "").strip()
    except json.JSONDecodeError:
        return raw.strip()


def _dates(now=None):
    sao_paulo = ZoneInfo("America/Sao_Paulo")
    local_now = now.astimezone(sao_paulo) if now else datetime.now(sao_paulo)
    return (
        (local_now.date() - timedelta(days=1)).isoformat(),
        local_now.date().replace(day=1).isoformat(),
    )


def handler(event, context):
    operational_date, current_competence = _dates()
    payload = json.dumps({
        "operational_date": operational_date,
        "current_competence": current_competence,
    }).encode("utf-8")
    url = os.environ["GATEWAY_BASE_URL"].rstrip("/") + "/internal/v2/operational-cycles/dispatch-daily"
    request = urllib.request.Request(url, data=payload, method="POST", headers={
        "content-type": "application/json",
        "x-hoko-internal-secret": _secret_value(),
    })
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read().decode("utf-8")
            result = json.loads(body) if body else {}
            print(json.dumps({
                "event": "operational_dispatch_completed",
                "operational_date": operational_date,
                "current_competence": current_competence,
                "eligible": result.get("eligible"),
                "created": result.get("created"),
            }))
            return result
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        print(json.dumps({
            "event": "operational_dispatch_failed",
            "status": error.code,
            "operational_date": operational_date,
            "response": body[:500],
        }))
        raise

