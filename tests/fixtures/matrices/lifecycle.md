# Lifecycle

Models the junction link-pair state machine driven through `Repository.link` and `Repository.unlink`.

## Reading

- Each row matches one `(from, event)` pair and concludes `to`, `outcome`, and `emitted`.
- `unlinked` is the initial state before a pair is linked.
- `linked` holds an active junction row for the pair.
- `state` is `holds` when the current implementation satisfies the transition.

## Axes

| column  | part      | from                                                         |
| ------- | --------- | ------------------------------------------------------------ |
| from    | condition | Prior junction pair state (`unlinked`, `linked`)             |
| event   | condition | Invoked junction operation (`link`, `unlink`)                |
| to      | outcome   | Resulting junction pair state (`unlinked`, `linked`)         |
| outcome | outcome   | Call effect (`mutated`, `noop`)                              |
| emitted | outcome   | Event emitted during transition (`absent`, `link`, `unlink`) |

## Transitions

| id          | from     | event  | to       | outcome | emitted | why                                                                | state | today |
| ----------- | -------- | ------ | -------- | ------- | ------- | ------------------------------------------------------------------ | ----- | ----- |
| lifecycle-1 | unlinked | link   | linked   | mutated | link    | Linking an unlinked pair creates the junction row and emits link.  | holds |       |
| lifecycle-2 | linked   | link   | linked   | noop    | absent  | Linking an already linked pair is idempotent and emits nothing.    | holds |       |
| lifecycle-3 | linked   | unlink | unlinked | mutated | unlink  | Unlinking a linked pair removes the junction row and emits unlink. | holds |       |
| lifecycle-4 | unlinked | unlink | unlinked | noop    | absent  | Unlinking an unlinked pair is a no-op and emits nothing.           | holds |       |
