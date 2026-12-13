"""Add guests to the guest-link list and print each guest's link (docs/SectionsSpec.md 2-0).

Usage (from the project root):
  python3 scripts/AddGuest.py 민지 "김민지 선배님"   add each name with a new random key, print its link
  python3 scripts/AddGuest.py                       print every guest's link

The list is docs/cover-studies/share/guests.json ({"<key>": "<name>"}), committed and copied to the site root by
scripts/BuildSite.py; a link is https://jinyongharim.com/?k=<key>. The repository is public, so every name in the
list is public too. Names longer than 12 letters are cut on the cover. Push to main to deploy new guests.
"""
import json
import pathlib
import secrets
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
GUESTS_FILE = ROOT / 'docs' / 'cover-studies' / 'share' / 'guests.json'
SITE_URL = 'https://jinyongharim.com'
# Lowercase letters and digits without look-alikes (0/o, 1/l/i), so a key read aloud or retyped still works.
KEY_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
KEY_LENGTH = 6
NAME_MAX_LETTERS = 12


def load_guests() -> dict[str, str]:
    if not GUESTS_FILE.is_file():
        return {}

    return json.loads(GUESTS_FILE.read_text(encoding='utf-8'))


def make_key(taken: set[str]) -> str:
    while True:
        key = ''.join(secrets.choice(KEY_LETTERS) for _ in range(KEY_LENGTH))

        if key not in taken:
            return key


def get_link(key: str) -> str:
    return f'{SITE_URL}/?k={key}'


def main() -> None:
    guests = load_guests()
    names = [' '.join(arg.split()) for arg in sys.argv[1:]]

    if not names:
        for key, name in guests.items():
            print(f'{name}\t{get_link(key)}')

        return

    for name in names:
        if not name:
            sys.exit('AddGuest failed: an empty name')

        if name in guests.values():
            print(f'(note) {name} is already in the list; adding another link for this name')

        if len(name) > NAME_MAX_LETTERS:
            print(f'(note) {name} is longer than {NAME_MAX_LETTERS} letters; the cover shows only the first {NAME_MAX_LETTERS}')

        key = make_key(set(guests))
        guests[key] = name
        print(f'{name}\t{get_link(key)}')

    GUESTS_FILE.write_text(json.dumps(guests, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
