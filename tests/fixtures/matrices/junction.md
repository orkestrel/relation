# Junction

Authorizes and executes `Repository` junction operations (`link`, `unlink`, `links`) across relation kinds, pair presence, and storage health.

## Reading

- Each row concludes `outcome`, `code`, and `emitted` from one `Repository` junction call.
- `op` names the operation (`link`, `unlink`, `links`).
- `relation` classifies the relation name (`through`, `direct`, `unknown`).
- `pair` records initial junction membership (`absent`, `present`).
- `storage` records storage health (`clean`, `fault`).
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column   | part      | from                                                                                  |
| -------- | --------- | ------------------------------------------------------------------------------------- |
| op       | condition | `Repository` method (`link`, `unlink`, `links`)                                       |
| relation | condition | Relation classification (`through`, `direct`, `unknown`)                              |
| pair     | condition | Initial junction pair presence (`absent`, `present`)                                  |
| storage  | condition | Underlying storage health (`clean`, `fault`)                                          |
| outcome  | outcome   | Call outcome (`mutated`, `noop`, `listed`, `refused`)                                 |
| code     | outcome   | Thrown error code or `absent` (`absent`, `UNKNOWN_RELATION`, `NOT_THROUGH`, `DRIVER`) |
| emitted  | outcome   | Whether an event emitted (`yes`, `no`)                                                |

## Rules

| id          | op     | relation | pair    | storage | outcome | code             | emitted | why                                                                        | state | today |
| ----------- | ------ | -------- | ------- | ------- | ------- | ---------------- | ------- | -------------------------------------------------------------------------- | ----- | ----- |
| junction-1  |        | unknown  |         |         | refused | UNKNOWN_RELATION | no      | Any unknown relation name fails before storage access.                     | holds |       |
| junction-2  |        | direct   |         |         | refused | NOT_THROUGH      | no      | Any non-through relation rejects junction operations.                      | holds |       |
| junction-3  | link   | through  |         | fault   | refused | DRIVER           | no      | A failing junction write propagates the underlying database error.         | holds |       |
| junction-4  | link   | through  | absent  | clean   | mutated | absent           | yes     | Linking an absent pair inserts the junction row and emits link.            | holds |       |
| junction-5  | link   | through  | present | clean   | noop    | absent           | no      | Linking an already held pair catches CONFLICT cleanly without re-emitting. | holds |       |
| junction-6  | unlink | through  |         | fault   | refused | DRIVER           | no      | A failing junction delete propagates the underlying database error.        | holds |       |
| junction-7  | unlink | through  | present | clean   | mutated | absent           | yes     | Unlinking a present pair removes the junction row and emits unlink.        | holds |       |
| junction-8  | unlink | through  | absent  | clean   | noop    | absent           | no      | Unlinking an absent pair removes nothing and emits nothing.                | holds |       |
| junction-9  | links  | through  |         | fault   | refused | DRIVER           | no      | A failing junction query propagates the underlying database error.         | holds |       |
| junction-10 | links  | through  |         | clean   | listed  | absent           | no      | Listing links returns target keys without mutating or emitting.            | holds |       |
