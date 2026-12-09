# Account badge

Approved in conversation on 9 December 2026.

## Why

Threads on two accounts of one provider (Claude Code Personal and Claude Code Work) show the same
Claude mark, and the letters beside it came from the whole name, so both read "CC". The user
wants to tell accounts apart at a glance, as in the earlier CodeForge.

## What

- The provider's logo stays as it is. The account's mark sits small on its lower-right corner,
  filled with the account's colour when it has one (the earlier CodeForge's `ProviderInstanceIcon`
  badge).
- The mark shows when another turned-on account shares the provider, or the account has a colour
  or a mark of its own.
- By default the mark is letters from the account's own name, the provider's name left out:
  "Claude Code Personal" is PE, "Claude Code Work" is WO, "Side Project" is SP. A name with
  nothing of its own uses the whole name's initials.
- The user can set it in the account's Edit form: letters (one or two), an emoji, an icon from a
  set of 24 line icons, or an image.
- An image is shrunk to 64 × 64 in the browser, uploaded by an admin device, checked by its first
  bytes (PNG, JPEG, WebP, GIF; never SVG), and saved in the data folder as
  `account-icons/<sha256>.<ext>`. Its address is that name, so only someone who has the image can
  ask for it. Files no account uses are deleted when the server starts.
- Everywhere an account shows: thread rows, the rail, the account menu, the composer's account
  picker, Settings → Threads and Project settings, Settings → Accounts and the account dialog.
- A name is required, and two accounts of one provider cannot share it (`account_name_taken`).

## Approaches

- Image as a data URL inside the account record: no route, but the user asked for files in the
  data folder. Not taken.
- Icons from a fixed set bundled with the sidebar: simplest, but the entry bundle is 1.6 KB from
  its ceiling. The set loads on demand instead.
- Styles in `styles.css`: the CSS budget is exactly full. The badge's few rules are inline.

## Left to the builder

The order of the icon set, the exact sizes of the chip per logo size.
