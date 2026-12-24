# Tatra Bank ako Android aplikácia (APK)

Tatra Bank sa dá zabaliť do inštalovateľnej Android aplikácie cez Capacitor,
rovnakým postupom ako George-Update. Aplikácia používa ten istý účet
a tú istú databázu ako web, takže po prihlásení uvidíš svoje účty a platby.
Potrebuje pripojenie na internet.

## Čo už je v repozitári

- nastavenie aplikácie (názov **Tatra banka**, vlastný identifikátor prototypu),
- príprava vstupnej obrazovky aplikácie pri zostavení,
- platba prispôsobená aplikácii: web ďalej používa serverovú funkciu,
  aplikácia volá tú istú databázovú funkciu priamo, s rovnakou kontrolou
  údajov a ochranou proti dvojitej platbe.

## Krok, ktorý robíš ty sám v GitHube

Súbor pracovného postupu na zostavenie si musíš pridať sám, pretože
automatizácia doň zapisovať nemôže:

1. Otvor repozitár **Brumik926/tatra-bank** na GitHube.
2. Vytvor nový súbor s cestou `.github/workflows/android.yml`.
3. Vlož doň obsah súboru `android.yml`, ktorý si dostal spolu s týmto návodom.
4. Ulož ho (Commit changes) do vetvy `main`.

## Zostavenie

- Po uložení súboru sa zostavenie spustí samo. Neskôr sa spustí pri každej
  zmene kódu na `main`, alebo ručne: **Actions → Android APK (Capacitor)
  → Run workflow**.
- Priebeh sleduj v záložke **Actions**. Zelená fajka znamená úspech,
  červený krížik chybu — v takom prípade pošli názov kroku, ktorý zlyhal,
  a posledné riadky jeho výpisu.
- Hotový inštalačný balíček nájdeš v úspešnom behu dole v časti
  **Artifacts** pod názvom **tatra-bank-apk**. Stiahni ho a rozbaľ,
  vnútri je `Tatra banka.apk`.

## Inštalácia a kontrola spustenia

1. Prenes `Tatra banka.apk` do telefónu a nainštaluj ho. Android sa môže
   opýtať na povolenie inštalovať z neznámeho zdroja — povoľ ho len
   pre aplikáciu, z ktorej APK otváraš.
2. Spusti aplikáciu **Tatra banka**. Má sa zobraziť prihlasovacia obrazovka
   v tmavej téme, nie biela prázdna stránka.
3. Prihlás sa svojím existujúcim účtom a skontroluj, či vidíš účty
   a zostatky rovnako ako na webe.
4. Ak chceš overiť aj platbu, pošli najprv malú sumu a skontroluj,
   či sa objaví v pohyboch a zostatok sa zmení len raz.

Ak sa aplikácia nespustí, ostane na bielej obrazovke alebo prihlásenie
zlyhá, zapíš si presne, čo vidíš, a pošli to na opravu. Samotné úspešné
zostavenie ešte neznamená, že aplikácia na telefóne beží — to overí až
táto kontrola.
