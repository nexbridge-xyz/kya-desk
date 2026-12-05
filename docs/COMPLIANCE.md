# Compliance

*Draft for review. It says the same as the "Regulatory fit" section of [PATH-TO-MAINNET.md](PATH-TO-MAINNET.md).*

KYA Desk is designed to support an issuer's existing obligations, not to replace them. This document is not legal advice; each issuer confirms the fit with its own counsel.

- **Japan.** The Payment Services Act treats fiat-denominated stablecoins as electronic payment instruments ([Article 2(5)](https://laws.e-gov.go.jp/law/421AC0000000059)). The FSA explains that banks and fund transfer service providers issue them, or trust companies through a trust structure ([FSA briefing material, March 2022](https://www.fsa.go.jp/common/diet/208/03/setsumei.pdf)). For agent wallets, KYA Desk gives such an issuer control over who may hold the token, a freeze that every app must respect and a record of each decision.
- **European Union.** Under MiCA, a crypto-asset that aims to keep a stable value by referencing one official currency is an e-money token ([Article 3(1)(7)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114)). It is offered to the public or admitted to trading in the Union by its issuer, authorised as a credit institution or an electronic money institution, or by others with the issuer's written consent ([Article 48(1)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1114)). The Desk works the same way for such a token.
- **EU AI Act.** Article 12 requires high-risk AI systems to allow the automatic recording of events (logs), and Articles 19(1) and 26(6) require their providers and deployers to keep those logs ([Regulation (EU) 2024/1689](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32024R1689)). The Desk's evidence log is the issuer's own record of every decision, load, payment and freeze, with its time and chain reference; where an agent falls in scope, it can sit alongside those logs.
- **A lawful route to a person.** The Desk holds proof results, never personal data. A court order starts Concordium's [identity disclosure process](https://docs.concordium.com/en/mainnet/learn/identity/identity-disclosure-processes.html); no app can.

NexBridge supplies software. It holds neither customer funds nor the governance key, and for each deployment model it confirms with counsel whether its role needs a registration.
