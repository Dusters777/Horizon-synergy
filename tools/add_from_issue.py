"""Reads the issue form from the BODY variable. The text is treated as data and is never run."""
import os
import re

from horizon.cli import add

fields = {}
for part in re.split(r"^### ", os.environ.get("BODY", ""), flags=re.M)[1:]:
    head, _, rest = part.partition("\n")
    value = rest.strip()
    fields[head.strip().lower()] = "" if value == "_No response_" else value.splitlines()[0].strip() if value else ""
add(fields.get("symbol", ""), fields.get("name", "") or fields.get("symbol", ""), fields.get("class", ""),
    fields.get("quoted per us dollar?", "No").lower() == "yes")
