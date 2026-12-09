# Ticket contract

The on-chain rules for one ticket. Product behavior is in [features](features.md). The sale sequence is in [workflows](workflows.md). How the process is started is in [deployment](deployment.md).

The program crate is `contracts/`. The folder name is `contracts`, not `programs`. The crate name is `sorak`. The API crate `sorak-server` calls `sorak::entry` and `crate::instruction::*`. It does not call a nested `crate::sorak` module.

Program id: `JBa9UsZ1istFC3GMrNr7rp1RWJWBqrAv2E5jX7sHyfHB`.

In the target deployment, Solana is the record of uniqueness, ownership, and the resale cap. The Anchor program is the only writer of those rules. The Axum API is the only component that submits those transactions. Next.js displays the result. The chain does not take rupiah and does not know who a person is.

The current build does not send these transactions to a public cluster. It runs the same program in-process. The target modes, resale escrow, gate proof, and chain operations are in [onchain](onchain.md). This file is the current program contract.

## What one ticket is

Each ticket is one Token-2022 mint and one ticket account owned by the program.

- Supply 1, decimals 0. The issue instruction mints that one token and revokes mint authority in the same transaction. Freeze authority and the permanent delegate stay with the program. Supply cannot be raised later.
- The token account is program-derived. It is created frozen. The fan has no key to it. The API hot key is not its owner.
- Token-2022 rejects a transfer from a frozen account, including one signed by the permanent delegate. `move_token` thaws the source, `transfer_checked` of amount 1 and decimals 0, then freezes the destination and the source again before that instruction returns. There is no thaw instruction a caller can submit alone.
- The NonTransferable extension is not used. Primary sale and resale have to move this same mint.
- The ticket account stores the state, the class, the holder, and, while listed, the asking price. That account is the source of truth. There is no separate metadata account.
- The fan-facing id is the ticket number. The mint address appears only in the ticket disclosure.

States match the website: Issued, Held, Owned, Listed, Redeemed. `Redeemed` is terminal. Redeem does not move or burn the mint.

## Instructions

These are the instructions in the current program. Only the API submits them. A browser signature on checkout is a System Program transfer of the hold amount. It is not one of these instructions.

The target escrow, gate, and cancellation instructions are listed in [onchain](onchain.md). They are not in this build.

| Instruction | What it may do |
| --- | --- |
| `initialize` | Stores the admin and the hot key. Creates the config and the delegate PDA |
| `rotate_hot_key` | Replaces the hot key. Does not change the upgrade authority |
| `create_class` | One class: face price, quantity, resale flag, cap percent |
| `tighten_cap` | Lowers the cap, or turns resale off. Cannot loosen the cap or turn resale back on |
| `issue_ticket` | Mints one token for one seat into the frozen escrow, then revokes mint authority |
| `hold_ticket` | Issued → Held for a primary buyer, or Listed → Held for a resale buyer. The buyer account must be the program-derived holder |
| `release_ticket` | Primary hold returns to Issued. Resale hold returns to Listed. The hold id must match |
| `complete_primary` | Held → Owned. Moves the mint from the event escrow to the buyer's frozen account. The same hold and the same buyer may be submitted again and stays owned by that buyer |
| `list_ticket` | Owned → Listed at a price at or below the cap stored on the class. The price is written on the ticket account |
| `cancel_listing` | Listed → Owned for that seller, when the ticket is not in a resale hold |
| `complete_resale` | Held → Owned. Moves the same mint. The price checked is the one stored at listing, against the class cap |
| `redeem` | Owned → Redeemed. The mint stays. A second redeem fails |

`complete_primary` and `complete_resale` fail when another holder already owns the ticket. The extra payment is refunded. It does not become a second ticket.

## What the program refuses

- A destination that the program did not derive.
- A gift, an export, or a standard token transfer. The account is frozen and its owner is the program.
- A standalone thaw, or a burn that would let the token leave.
- A second mint, a supply increase, or a remint of the same seat.
- A second hold, a sale of a redeemed ticket, or clearing `Redeemed`.
- A listing or a resale when resale is off, or when the stored price is above the cap.
- A cap that is higher than the one already stored.

The cap checked at resale is the price stored when the listing was created, not a price the client sends on the last call.

## Keys

The hot key may submit a legal instruction for a registered holder. It is not the token owner and not the program upgrade authority. It cannot mint a second ticket, raise the cap, leave an account thawed, or send the mint to an outside wallet. Rotate it with `rotate_hot_key` if it leaks. A leaked hot key can still request a legal sale, which is why it is not the upgrade authority.

## Current runtime

`CHAIN_MODE` other than `memory` exits. `memory` runs the program in-process through solana-program-test. The ledger is new every time the API process starts. Those transactions are not sent to a public Solana cluster. Publishing, paying, resale, and redeem all use that same ledger. A second publish of the same seat is skipped.

When `DEVNET_RPC` is set, `sorak::devnet` in this same crate writes one public copy. That copy is one Token-2022 mint: supply 1, decimals 0, the token account frozen, mint authority revoked in that transaction, and the freeze authority and permanent delegate set to the program delegate. The API starts the write and stores the signature. It does not build the token instructions. The copy is not the in-process ledger, and it does not move on resale.

The Anchor CLI, the Solana CLI, and `cargo-build-sbf` are not required. `cargo test` in `contracts/` checks the ticket rules on this machine. It does not deploy the program.

Both `contracts/Cargo.toml` and `server/Cargo.toml` patch `solana-invoke` to `contracts/invoke-host`, so the in-process invoke matches the host. The server depends on `sorak` with the `svm` feature. `solana-sysvar` stays pinned at 2.3.0.

A proof link on the ticket may open the local ledger at `http://127.0.0.1:8080/rpc`. That read is not a mainnet explorer.

## Target runtime

`devnet` and `mainnet-beta` become real modes. The API submits signed transactions, an indexer reads program events, and a reconciler compares the chain with MySQL. The chain becomes the owner of ticket state and MySQL becomes the read model. Account seeds, new instructions, keys, outbox, fees, failure handling, and the audit gates are in [onchain](onchain.md). The proposed account layout and resale state machine must be frozen in the IDL before phase 0.
