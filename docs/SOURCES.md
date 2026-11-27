# Fuentes Farmacológicas Verificadas — NDC Scanner Pro (v2.0.0)

Todos los datos clínicos de la biblioteca offline fueron extraídos y verificados contra etiquetas oficiales **FDA Structured Product Labeling (SPL) / DailyMed**, **FDA National Drug Code Directory**, **NIH/NLM RxNav**, **USP <797> (Revisión Oficial efectiva 1 nov 2023)** y la lista vigente **NIOSH 2024 List of Hazardous Drugs in Healthcare Settings (DHHS/NIOSH Pub. 2025-103)**.

## 1. APIs Oficiales Consultadas en Vivo

| Fuente Oficial | Uso | Acceso |
|---|---|---|
| **openFDA Drug Label API** (`api.fda.gov/drug/label.json`) | Etiquetas SPL completas, reconstitución, dilución, advertencias, `set_id`, `effective_time` | Directo HTTPS (CORS `*`) |
| **openFDA NDC Directory** (`api.fda.gov/drug/ndc.json`) | Validación oficial de `package_ndc`, `product_ndc`, registrante y empaque | Directo HTTPS (CORS `*`) |
| **NIH / NLM RxNav NDC Properties** (`rxnav.nlm.nih.gov/REST/ndcproperties.json`) | Resolución oficial de NDC 10 y 11 dígitos a `ndc10`, `rxcui` y `splSetIdItem` de DailyMed | Directo HTTPS (CORS `*`) |
| **DailyMed (NLM / NIH)** (`dailymed.nlm.nih.gov`) | Enlaces directos a inserts oficiales por `setid` y API REST v2 vía puente nativo Android | Enlace directo + APK Nativo |

## 2. Biblioteca Offline Verificada (30 Presentaciones · 27 Medicamentos Prioritarios)

| Medicamento | Fabricante / Etiqueta | NDC Principal | SPL `set_id` | Revisión SPL | Enlace DailyMed |
|---|---|---|---|---|---|
| Vancomycin HCl 1 g | Meitheal Pharmaceuticals Inc. | `71288-023-20` | `033efc76-11d5-4a93-91de-56ed41bab9c3` | 2026-07-08 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=033efc76-11d5-4a93-91de-56ed41bab9c3) |
| Vancomycin HCl 1 g | Hospira, Inc. | `0409-6509-01` | `91c050cf-3b2d-48bc-7297-e8dc68225e5a` | 2025-01-16 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=91c050cf-3b2d-48bc-7297-e8dc68225e5a) |
| Ceftriaxone Sodium 1 g | Hospira, Inc | `0409-7332-01` | `03283208-8616-4117-9d2b-aa8046017a4f` | 2026-01-19 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=03283208-8616-4117-9d2b-aa8046017a4f) |
| Ceftriaxone Sodium 10 g PBP | Sandoz Inc | `0781-3210-46` | `53df951b-2eee-44b1-bae2-df7ed85bc0ed` | 2025-02-28 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=53df951b-2eee-44b1-bae2-df7ed85bc0ed) |
| Cefepime HCl 1 g / 2 g | Sagent Pharmaceuticals | `25021-122-50` | `de477f37-40f6-4295-ae72-a2ee36a8922e` | 2026-08-03 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=de477f37-40f6-4295-ae72-a2ee36a8922e) |
| Cefazolin Sodium 1 g | WG Critical Care, LLC | `44567-120-25` | `00dd6da7-50a8-44c9-b2dc-7948973df392` | 2026-01-07 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=00dd6da7-50a8-44c9-b2dc-7948973df392) |
| Ceftazidime 1 g / 2 g | Sagent Pharmaceuticals | `25021-128-50` | `112c5457-8d71-49f5-b531-9761d7d38c93` | 2026-08-03 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=112c5457-8d71-49f5-b531-9761d7d38c93) |
| Ceftaroline (TEFLARO) | Allergan, Inc. | `0456-0600-01` | `3ecde48b-75a2-4beb-9999-369f3f61bb8a` | 2024-11-20 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=3ecde48b-75a2-4beb-9999-369f3f61bb8a) |
| Ertapenem Sodium 1 g | Sagent Pharmaceuticals | `25021-199-66` | `124775ed-1271-4581-be52-b7a08c91283d` | 2026-01-09 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=124775ed-1271-4581-be52-b7a08c91283d) |
| Meropenem 500 mg / 1 g | Xellia Pharmaceuticals USA | `70594-076-01` | `06d84c55-94ff-46e5-8477-b8881c12eb0a` | 2024-07-10 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=06d84c55-94ff-46e5-8477-b8881c12eb0a) |
| Piperacillin/Tazobactam 3.375 g | WG Critical Care, LLC | `44567-804-01` | `17a400ae-cbaa-4d07-95f4-c6917dfc0585` | 2026-09-22 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=17a400ae-cbaa-4d07-95f4-c6917dfc0585) |
| Piperacillin/Tazobactam 4.5 g | Fresenius Kabi USA, LLC | `63323-983-41` | `1eb40c84-0cb3-4648-a39f-f4ebc4dbcb16` | 2021-04-02 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1eb40c84-0cb3-4648-a39f-f4ebc4dbcb16) |
| Ampicillin Sodium 1 g / 2 g | WG Critical Care, LLC | `44567-104-01` | `12b6ac82-ca74-4f88-99ea-ae4a1c419b70` | 2026-06-22 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=12b6ac82-ca74-4f88-99ea-ae4a1c419b70) |
| Ampicillin/Sulbactam 3 g | Meitheal Pharmaceuticals Inc. | `71288-032-91` | `006f9a3f-b4e3-4aa5-ac65-6cc3d3e2582d` | 2026-07-22 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=006f9a3f-b4e3-4aa5-ac65-6cc3d3e2582d) |
| Daptomycin 500 mg | NorthStar RxLLC | `72603-147-01` | `01f3f32a-fac1-4a8f-b205-4601046f0b5c` | 2023-04-19 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=01f3f32a-fac1-4a8f-b205-4601046f0b5c) |
| Doxycycline Hyclate 100 mg | Slate Run Pharmaceuticals | `70436-032-35` | `f31e69fc-e513-40e4-91b5-22ccf1ed9437` | 2026-10-09 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f31e69fc-e513-40e4-91b5-22ccf1ed9437) |
| Aztreonam 1 g / 2 g | Fresenius Kabi USA, LLC | `63323-402-03` | `302fd27d-0a22-44ea-91fb-1b1ffcf17a1f` | 2022-04-30 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=302fd27d-0a22-44ea-91fb-1b1ffcf17a1f) |
| Gentamicin Sulfate 40 mg/mL | Fresenius Kabi USA, LLC | `63323-010-41` | `0cce2238-28d3-4280-b520-ffc3067a2ffa` | 2023-10-31 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=0cce2238-28d3-4280-b520-ffc3067a2ffa) |
| Tobramycin Sulfate 40 mg/mL | Fresenius Kabi USA, LLC | `63323-303-21` | `9a5cecd6-aa65-42d2-b15a-06b4fcebcc0f` | 2024-02-07 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=9a5cecd6-aa65-42d2-b15a-06b4fcebcc0f) |
| Amikacin Sulfate 500 mg/2 mL | Hikma Pharmaceuticals USA | `0641-6166-01` | `0b56f6df-a05d-4520-8bf0-d7cefe20f6ad` | 2024-04-08 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=0b56f6df-a05d-4520-8bf0-d7cefe20f6ad) |
| Clindamycin Phosphate 150 mg/mL | Pharmacia & Upjohn / Pfizer | `0009-0870-21` | `05a75685-0af5-407c-ac57-e380c882b49d` | 2026-07-29 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=05a75685-0af5-407c-ac57-e380c882b49d) |
| Metronidazole 500 mg/100 mL | Hospira, Inc. | `0409-0152-01` | `49360d6f-c8b3-420e-af75-154cf7b05255` | 2026-11-02 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=49360d6f-c8b3-420e-af75-154cf7b05255) |
| Acyclovir Sodium 50 mg/mL | ProPharma Distribution (reempaq.) | `84549-155-20` | `23a7cf9e-f21b-06c2-e063-6394a90aa623` | 2025-07-18 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=23a7cf9e-f21b-06c2-e063-6394a90aa623) |
| Fluconazole 400 mg/200 mL | Sagent Pharmaceuticals | `25021-184-82` | `02f74fe7-0649-46c5-a06a-0700cd265773` | 2026-08-17 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=02f74fe7-0649-46c5-a06a-0700cd265773) |
| Micafungin Sodium 100 mg | Sagent Pharmaceuticals | `25021-190-10` | `33e579c1-b315-44cb-a690-e2dd2cdf44ee` | 2025-11-08 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=33e579c1-b315-44cb-a690-e2dd2cdf44ee) |
| Caspofungin Acetate 50 / 70 mg | Sagent Pharmaceuticals | `25021-194-10` | `08fb61ee-a05a-4ce1-934c-8cd26c5733db` | 2026-07-29 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=08fb61ee-a05a-4ce1-934c-8cd26c5733db) |
| Ganciclovir Sodium 500 mg (NIOSH) | Pharmascience Inc. | `51817-171-01` | `3059c2da-d4a7-4aea-828c-20e671cb875c` | 2022-12-21 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=3059c2da-d4a7-4aea-828c-20e671cb875c) |
| Sodium Chloride 0.9% VIAFLEX | Baxter Healthcare Corp. | `0338-0049-04` | `f55bd888-5e01-474d-871b-24654c070178` | 2024-07-24 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=f55bd888-5e01-474d-871b-24654c070178) |
| Lactated Ringer's VIAFLEX | Baxter Healthcare Company | `0338-0117-04` | `dad7735c-709b-40ea-ab7a-15577e24a966` | 2025-10-29 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=dad7735c-709b-40ea-ab7a-15577e24a966) |
| INFUVITE ADULT (Multivitaminas IV) | Sandoz Inc | `54643-5649-1` | `14c7bfc5-07e8-400f-b8ff-5e4794dd2805` | 2024-11-06 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=14c7bfc5-07e8-400f-b8ff-5e4794dd2805) |
| Ondansetron HCl 4 mg/2 mL | Eugia US LLC | `55150-125-02` | `1cc94c7a-617c-4238-8248-e3fabc9612c7` | 2024-01-02 | [SPL](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1cc94c7a-617c-4238-8248-e3fabc9612c7) |

## 3. Estándares Regulatorios y Guías

- **GS1 General Specifications** (Application Identifiers `01`, `10`, `11`, `17`, `21`, FNC1/ASCII 29, Mod-10 check digit, UPC-E expansion).
- **FDA 21 CFR 207** (formatos NDC de 10 dígitos `4-4-2`, `5-3-2`, `5-4-1`, formato HIPAA de 11 dígitos `5-4-2`, y regla propuesta FDA de 12 dígitos `6-4-2`).
- **USP General Chapter `<797>` Pharmaceutical Compounding — Sterile Preparations** (Revisión Oficial vigente desde el 1 de noviembre de 2023).
- **USP General Chapter `<800>` Hazardous Drugs — Handling in Healthcare Settings** y **NIOSH List of Hazardous Drugs in Healthcare Settings, 2024** (DHHS/NIOSH Publication No. 2025-103).
