# RepeaterBookPausedField

Settings block shown in place of the RepeaterBook token field while Studio's RepeaterBook access is suspended.

## Purpose

Says that RepeaterBook is paused, that tokens made for other apps won't work, and that the user's RepeaterBook account is unaffected. Lets the user remove a token saved by an earlier version. See [api-keys.md](../../../../docs/features/app-shell/api-keys.md).

## Props

None. Saved state comes from `useRepeaterBookSettings`.

## Usage

```tsx
<RepeaterBookPausedField />
```

Must render inside a router (uses `Link`).

## Behaviour

- Root element carries `settings-repeaterbook`, so links to that section still land.
- There is no input and no setup steps.
- **Remove saved token** shows only while a token is saved. It deletes the token from this browser; it does not revoke it at RepeaterBook.

## Related

- [CredentialSetupField](CredentialSetupField.md)
