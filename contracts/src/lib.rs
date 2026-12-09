#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token_2022::{self, Token2022};
use anchor_spl::token_interface::{Mint, TokenAccount};

pub mod state;

#[cfg(feature = "svm")]
pub mod devnet;
#[cfg(feature = "svm")]
pub mod svm;

use state::*;

pub use anchor_lang::prelude::Pubkey;

declare_id!("JBa9UsZ1istFC3GMrNr7rp1RWJWBqrAv2E5jX7sHyfHB");

#[program]
pub mod sorak {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, hot_key: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.hot_key = hot_key;
        config.delegate_bump = ctx.bumps.delegate;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn rotate_hot_key(ctx: Context<RotateHotKey>, hot_key: Pubkey) -> Result<()> {
        ctx.accounts.config.hot_key = hot_key;
        Ok(())
    }

    pub fn create_class(
        ctx: Context<CreateClass>,
        event_id: [u8; 32],
        class_id: [u8; 32],
        face_price: u64,
        quantity: u32,
        resale_allowed: bool,
        cap_percent: u16,
    ) -> Result<()> {
        configure_class(face_price, quantity, resale_allowed, cap_percent)?;
        let class = &mut ctx.accounts.class;
        class.event_id = event_id;
        class.class_id = class_id;
        class.face_price = face_price;
        class.quantity = quantity;
        class.issued = 0;
        class.resale_allowed = resale_allowed;
        class.cap_percent = cap_percent;
        class.bump = ctx.bumps.class;
        Ok(())
    }

    pub fn tighten_cap(ctx: Context<TightenCap>, next: Option<u16>) -> Result<()> {
        tighten(&mut ctx.accounts.class, next)?;
        Ok(())
    }

    pub fn issue_ticket(ctx: Context<IssueTicket>, seat: u32) -> Result<()> {
        note_issued(&mut ctx.accounts.class, seat)?;
        let bump = ctx.accounts.config.delegate_bump;
        let seeds: [&[u8]; 2] = [b"delegate", &[bump]];
        let signer = [&seeds[..]];
        token_2022::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::MintTo {
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.delegate.to_account_info(),
                },
                &signer,
            ),
            1,
        )?;
        token_2022::freeze_account(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::FreezeAccount {
                    account: ctx.accounts.escrow.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    authority: ctx.accounts.delegate.to_account_info(),
                },
                &signer,
            ),
        )?;
        token_2022::set_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                token_2022::SetAuthority {
                    current_authority: ctx.accounts.delegate.to_account_info(),
                    account_or_mint: ctx.accounts.mint.to_account_info(),
                },
                &signer,
            ),
            anchor_spl::token_2022::spl_token_2022::instruction::AuthorityType::MintTokens,
            None,
        )?;
        let ticket = &mut ctx.accounts.ticket;
        ticket.class = ctx.accounts.class.key();
        ticket.seat = seat;
        ticket.mint = ctx.accounts.mint.key();
        ticket.escrow = ctx.accounts.escrow.key();
        ticket.token_account = ctx.accounts.escrow.key();
        ticket.state = ISSUED;
        ticket.bump = ctx.bumps.ticket;
        remember(ticket, HISTORY_ISSUED, Pubkey::default(), 0, Clock::get()?.unix_timestamp);
        Ok(())
    }

    pub fn hold_ticket(ctx: Context<HoldTicket>, buyer: [u8; 32], hold_id: [u8; 16], resale: bool) -> Result<()> {
        let buyer = holder_pda(&buyer).0;
        require_keys_eq!(ctx.accounts.buyer.key(), buyer, SorakError::WrongHolder);
        if resale {
            hold_resale(&mut ctx.accounts.ticket, buyer, hold_id)?;
        } else {
            hold_primary(&mut ctx.accounts.ticket, buyer, hold_id)?;
        }
        Ok(())
    }

    pub fn release_ticket(ctx: Context<ReleaseTicket>, hold_id: [u8; 16]) -> Result<()> {
        release_hold(&mut ctx.accounts.ticket, hold_id)?;
        Ok(())
    }

    pub fn complete_primary(ctx: Context<CompletePrimary>, person: [u8; 32], hold_id: [u8; 16]) -> Result<()> {
        let buyer = ctx.accounts.holder.key();
        require_keys_eq!(buyer, holder_pda(&person).0, SorakError::WrongHolder);
        let ticket = &ctx.accounts.ticket;
        if ticket.state == OWNED && ticket.holder == buyer && ticket.settled_hold == hold_id {
            return Ok(());
        }
        let destination_state = ctx.accounts.destination.state;
        move_token(&ctx.accounts.token_program, &ctx.accounts.escrow, &ctx.accounts.mint, &ctx.accounts.destination, &ctx.accounts.delegate, ctx.accounts.config.delegate_bump, destination_state)?;
        state::complete_primary(
            &mut ctx.accounts.ticket,
            buyer,
            hold_id,
            ctx.accounts.destination.key(),
            Clock::get()?.unix_timestamp,
        )?;
        Ok(())
    }

    pub fn list_ticket(ctx: Context<ListTicket>, person: [u8; 32], price: u64) -> Result<()> {
        let seller = holder_pda(&person).0;
        require_keys_eq!(seller, ctx.accounts.ticket.holder, SorakError::WrongHolder);
        let class = &ctx.accounts.class;
        state::list_ticket(
            &mut ctx.accounts.ticket,
            seller,
            price,
            class.face_price,
            class.resale_allowed,
            class.cap_percent,
            Clock::get()?.unix_timestamp,
        )?;
        Ok(())
    }

    pub fn cancel_listing(ctx: Context<CancelListing>, person: [u8; 32]) -> Result<()> {
        let seller = holder_pda(&person).0;
        state::cancel_listing(&mut ctx.accounts.ticket, seller)?;
        Ok(())
    }

    pub fn complete_resale(ctx: Context<CompleteResale>, person: [u8; 32], hold_id: [u8; 16]) -> Result<()> {
        let buyer = ctx.accounts.holder.key();
        require_keys_eq!(buyer, holder_pda(&person).0, SorakError::WrongHolder);
        let ticket = &ctx.accounts.ticket;
        if ticket.state == OWNED && ticket.holder == buyer && ticket.settled_hold == hold_id {
            return Ok(());
        }
        let destination_state = ctx.accounts.destination.state;
        move_token(&ctx.accounts.token_program, &ctx.accounts.source, &ctx.accounts.mint, &ctx.accounts.destination, &ctx.accounts.delegate, ctx.accounts.config.delegate_bump, destination_state)?;
        let class = &ctx.accounts.class;
        state::complete_resale(
            &mut ctx.accounts.ticket,
            buyer,
            hold_id,
            ctx.accounts.destination.key(),
            class.face_price,
            class.resale_allowed,
            class.cap_percent,
            Clock::get()?.unix_timestamp,
        )?;
        Ok(())
    }

    pub fn redeem(ctx: Context<Redeem>) -> Result<()> {
        state::redeem(&mut ctx.accounts.ticket, Clock::get()?.unix_timestamp)?;
        Ok(())
    }
}

fn move_token<'info>(
    token_program: &Program<'info, Token2022>,
    source: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    destination: &InterfaceAccount<'info, TokenAccount>,
    delegate: &UncheckedAccount<'info>,
    delegate_bump: u8,
    destination_state: anchor_spl::token_2022::spl_token_2022::state::AccountState,
) -> Result<()> {
    let seeds: [&[u8]; 2] = [b"delegate", &[delegate_bump]];
    let signer = [&seeds[..]];
    let frozen = anchor_spl::token_2022::spl_token_2022::state::AccountState::Frozen;
    // Token-2022 rejects a transfer from a frozen account, even when the permanent delegate signs.
    // Thaw, move, and freeze again inside this instruction so no other transaction sees a thawed account.
    if source.state == frozen {
        token_2022::thaw_account(
            CpiContext::new_with_signer(
                token_program.to_account_info(),
                token_2022::ThawAccount {
                    account: source.to_account_info(),
                    mint: mint.to_account_info(),
                    authority: delegate.to_account_info(),
                },
                &signer,
            ),
        )?;
    }
    token_2022::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            token_2022::TransferChecked {
                from: source.to_account_info(),
                mint: mint.to_account_info(),
                to: destination.to_account_info(),
                authority: delegate.to_account_info(),
            },
            &signer,
        ),
        1,
        0,
    )?;
    if destination_state != frozen {
        token_2022::freeze_account(
            CpiContext::new_with_signer(
                token_program.to_account_info(),
                token_2022::FreezeAccount {
                    account: destination.to_account_info(),
                    mint: mint.to_account_info(),
                    authority: delegate.to_account_info(),
                },
                &signer,
            ),
        )?;
    }
    token_2022::freeze_account(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            token_2022::FreezeAccount {
                account: source.to_account_info(),
                mint: mint.to_account_info(),
                authority: delegate.to_account_info(),
            },
            &signer,
        ),
    )
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    /// CHECK: PDA signer for freeze authority and the permanent delegate. It holds no data.
    #[account(seeds = [b"delegate"], bump)]
    pub delegate: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RotateHotKey<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(event_id: [u8; 32], class_id: [u8; 32])]
pub struct CreateClass<'info> {
    #[account(mut)]
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = hot_key,
        space = 8 + Class::INIT_SPACE,
        seeds = [b"class", event_id.as_ref(), class_id.as_ref()],
        bump
    )]
    pub class: Account<'info, Class>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TightenCap<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"class", class.event_id.as_ref(), class.class_id.as_ref()], bump = class.bump)]
    pub class: Account<'info, Class>,
}

#[derive(Accounts)]
#[instruction(seat: u32)]
pub struct IssueTicket<'info> {
    #[account(mut)]
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"class", class.event_id.as_ref(), class.class_id.as_ref()], bump = class.bump)]
    pub class: Account<'info, Class>,
    #[account(
        init,
        payer = hot_key,
        space = 8 + Ticket::INIT_SPACE,
        seeds = [b"ticket", class.key().as_ref(), &seat.to_le_bytes()],
        bump
    )]
    pub ticket: Account<'info, Ticket>,
    /// CHECK: Program PDA. Freeze authority and permanent delegate. Never a user wallet.
    #[account(seeds = [b"delegate"], bump = config.delegate_bump)]
    pub delegate: UncheckedAccount<'info>,
    /// CHECK: Program-derived owner of unsold token accounts.
    #[account(seeds = [b"vault", class.event_id.as_ref()], bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(
        init,
        payer = hot_key,
        seeds = [b"mint", class.key().as_ref(), &seat.to_le_bytes()],
        bump,
        mint::decimals = 0,
        mint::authority = delegate,
        mint::freeze_authority = delegate,
        mint::token_program = token_program,
        extensions::permanent_delegate::delegate = delegate,
    )]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = hot_key,
        seeds = [b"escrow", mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = vault,
        token::token_program = token_program,
    )]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(person: [u8; 32])]
pub struct HoldTicket<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ticket: Account<'info, Ticket>,
    /// CHECK: Buyer PDA derived from the person id passed in the instruction.
    #[account(seeds = [b"holder", person.as_ref()], bump)]
    pub buyer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ReleaseTicket<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ticket: Account<'info, Ticket>,
}

#[derive(Accounts)]
#[instruction(person: [u8; 32])]
pub struct CompletePrimary<'info> {
    #[account(mut)]
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ticket: Account<'info, Ticket>,
    /// CHECK: Buyer PDA. The fan has no key to it.
    #[account(seeds = [b"holder", person.as_ref()], bump)]
    pub holder: UncheckedAccount<'info>,
    /// CHECK: Permanent delegate PDA.
    #[account(seeds = [b"delegate"], bump = config.delegate_bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(mut, constraint = mint.key() == ticket.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, constraint = escrow.key() == ticket.escrow, token::mint = mint, token::token_program = token_program)]
    pub escrow: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = hot_key,
        seeds = [b"token", holder.key().as_ref(), mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = holder,
        token::token_program = token_program,
    )]
    pub destination: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ListTicket<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = class)]
    pub ticket: Account<'info, Ticket>,
    #[account(seeds = [b"class", class.event_id.as_ref(), class.class_id.as_ref()], bump = class.bump)]
    pub class: Account<'info, Class>,
}

#[derive(Accounts)]
pub struct CancelListing<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ticket: Account<'info, Ticket>,
}

#[derive(Accounts)]
#[instruction(person: [u8; 32])]
pub struct CompleteResale<'info> {
    #[account(mut)]
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut, has_one = class)]
    pub ticket: Account<'info, Ticket>,
    #[account(seeds = [b"class", class.event_id.as_ref(), class.class_id.as_ref()], bump = class.bump)]
    pub class: Account<'info, Class>,
    /// CHECK: Next holder PDA.
    #[account(seeds = [b"holder", person.as_ref()], bump)]
    pub holder: UncheckedAccount<'info>,
    /// CHECK: Permanent delegate PDA.
    #[account(seeds = [b"delegate"], bump = config.delegate_bump)]
    pub delegate: UncheckedAccount<'info>,
    #[account(mut, constraint = mint.key() == ticket.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, constraint = source.key() == ticket.token_account, token::mint = mint, token::token_program = token_program)]
    pub source: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = hot_key,
        seeds = [b"token", holder.key().as_ref(), mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = holder,
        token::token_program = token_program,
    )]
    pub destination: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Redeem<'info> {
    pub hot_key: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = hot_key)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub ticket: Account<'info, Ticket>,
}
