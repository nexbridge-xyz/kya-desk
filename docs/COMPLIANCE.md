# Compliance

*Draft for review. It says the same as the "Regulatory fit" section of [PATH-TO-MAINNET.md](PATH-TO-MAINNET.md).*

KYA Desk is designed to support an issuer's existing obligations, not to replace them. This document is not legal advice; each issuer confirms the fit with its own counsel.

- **Japan.** Under the Payment Services Act, fiat-backed stablecoins are electronic payment instruments, and banks, fund transfer service providers and trust companies can issue them. For agent wallets, KYA Desk gives such an issuer control over who may hold the token, a freeze that every app must respect and a record of each decision.
- **European Union.** Under MiCA, a stablecoin that references one official currency is an e-money token, issued by a credit institution or an e-money institution. The Desk works the same way for such a token.
- **EU AI Act Article 12.** The evidence log records every decision, load, payment and freeze with its time and chain reference. It is designed to support record keeping under Article 12.
- **A lawful route to a person.** The Desk holds proof results, never personal data. A court order starts Concordium's [identity disclosure process](https://docs.concordium.com/en/mainnet/learn/identity/identity-disclosure-processes.html); no app can.

NexBridge supplies software. It holds neither customer funds nor the governance key, and for each deployment model it confirms with counsel whether its role needs a registration.
