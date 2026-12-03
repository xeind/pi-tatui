#!/bin/zsh
# capture_colours.sh — print the colours of compact tool rows in a fullscreen pi pane.
#
# Usage: capture_colours.sh <rex-block-id>        capture the block with `rex capture --format=html`
#        capture_colours.sh --html <file>         read a capture saved earlier
#
# For each row whose text (after the status glyph) starts with Ran, Read, Edited, Searched
# or Fetched, prints the verb and its colour; for Edited rows, also the colours of the +N
# and −N counts. Then prints every other line containing FAIL with the colour of "FAIL",
# and every file:line location with its colour. Colours print as hex, followed by the
# names of the matching colours in the active pi theme (PI_THEME_FILE, default: the theme
# named in ~/.pi/agent/settings.json).
setopt err_exit no_unset pipe_fail

if [[ ${1:-} == --html && -n ${2:-} ]]; then
  html_file=$2
elif [[ -n ${1:-} && $1 != -* ]]; then
  html_file=$(mktemp -t capture_colours)
  trap 'rm -f $html_file' EXIT
  rex capture -b $1 --format=html > $html_file
else
  print -u2 "usage: capture_colours.sh <rex-block-id> | --html <file>"
  exit 2
fi

theme_file=${PI_THEME_FILE:-}
if [[ -z $theme_file ]]; then
  theme_name=$(jq -r '.theme // empty' ~/.pi/agent/settings.json 2>/dev/null || true)
  [[ -n $theme_name ]] && theme_file=~/.pi/agent/themes/$theme_name.json
fi

python3 -I - $html_file ${theme_file:-} <<'PYTHON'
import html, json, re, sys

html_file = sys.argv[1]
theme_file = sys.argv[2] if len(sys.argv) > 2 else ""

# Theme colour names by hex, so "#e82424" prints as "#e82424 (error, toolDiffRemoved, ...)".
names = {}
if theme_file:
    try:
        theme = json.load(open(theme_file))
        variables = theme.get("vars") or {}
        for key, value in (theme.get("colors") or {}).items():
            value = variables.get(value, value) if isinstance(value, str) else value
            if isinstance(value, str) and value.startswith("#"):
                names.setdefault(value.lower(), []).append(key)
    except (OSError, ValueError) as error:
        print(f"warning: theme not read: {error}", file=sys.stderr)

def describe(colour):
    if colour is None:
        return "default"
    matched = names.get(colour)
    return f"{colour} ({', '.join(matched)})" if matched else colour

# One capture line is a run of <div style="display: inline;..."> spans and bare text.
SPAN = re.compile(r'<div style="display: inline;([^"]*)">(.*?)</div>', re.S)
COLOUR = re.compile(r'(?:^|;)color: rgb\((\d+), (\d+), (\d+)\)')

def segments(raw_line):
    """[(text, hex colour or None)] for one captured line."""
    out, position = [], 0
    for match in SPAN.finditer(raw_line):
        if match.start() > position:
            out.append((html.unescape(re.sub(r"<[^>]+>", "", raw_line[position:match.start()])), None))
        colour = COLOUR.search(match.group(1))
        hex_colour = "#%02x%02x%02x" % tuple(int(c) for c in colour.groups()) if colour else None
        out.append((html.unescape(match.group(2)), hex_colour))
        position = match.end()
    if position < len(raw_line):
        out.append((html.unescape(re.sub(r"<[^>]+>", "", raw_line[position:])), None))
    return out

def colour_at(parts, index):
    """Colour of the character at index in the line's plain text."""
    for text, colour in parts:
        if index < len(text):
            return colour
        index -= len(text)
    return None

raw = open(html_file, encoding="utf-8").read()
raw = re.sub(r'^<div style="font-family[^"]*">', "", raw)
VERB_ROW = re.compile(r"^\s*\S\s+(Ran|Read|Edited|Searched|Fetched)\b")
COUNT = re.compile(r"(?<!\S)([+−-]\d+)(?!\S)")
LOCATION = re.compile(r"[\w./~-]+\.\w+:\d+(?::\d+)?")

for number, raw_line in enumerate(raw.split("\n"), 1):
    parts = segments(raw_line)
    text = "".join(t for t, _ in parts)
    row = VERB_ROW.match(text)
    if row:
        verb = row.group(1)
        report = f"line {number}: {verb} = {describe(colour_at(parts, row.start(1)))}"
        if verb == "Edited":
            for count in COUNT.finditer(text):
                report += f"  {count.group(1)} = {describe(colour_at(parts, count.start(1)))}"
        print(report + f"    | {text.strip()}")
        continue
    fail = text.find("FAIL")
    if fail >= 0:
        print(f"line {number}: FAIL = {describe(colour_at(parts, fail))}    | {text.strip()}")
    for location in LOCATION.finditer(text):
        print(f"line {number}: location {location.group(0)} = {describe(colour_at(parts, location.start()))}    | {text.strip()}")
PYTHON
