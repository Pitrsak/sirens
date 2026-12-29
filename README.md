# Sirens

Sirens je program, ve kterém si vytvoříte vlastní zvuk, složíte z něj hudbu a díváte se na obraz, který na ni reaguje. Na záložce `Sound` stavíte nástroje z bloků. Na záložce `Song` píšete noty do krátkých úseků zvaných patterny a ty pak skládáte na časovou osu. Obraz skládáte z vrstev na záložce `Visual`.

## Spuštění

Potřebujete Python 3.13 z https://www.python.org/downloads/. Příkazy pište v terminálu ve složce projektu. Dostanete se do ní tak, že napíšete `cd `, přetáhnete složku do okna terminálu a stisknete Enter.

**macOS** (Terminál ve složce projektu):

    python3.13 -m venv .venv
    .venv/bin/python -m pip install -i https://service.iim.cz/devpi/root/mm1 -r requirements.txt
    .venv/bin/python main.py

**Windows** (PowerShell ve složce projektu). Python musí být 64bitový (Windows installer 64-bit):

    py -3.13 -m venv .venv
    .venv\Scripts\python -m pip install -i https://service.iim.cz/devpi/root/mm1 -r requirements.txt
    .venv\Scripts\python main.py

Příště už stačí jen poslední řádek.

## První vyzkoušení

1. **Vlastní zvuk:** na záložce `Sound` klikněte na `Add block` a vyberte `Oscillator`, který tvoří tón. Potom zmáčkněte `A` na klávesnici počítače.
2. **Obraz:** na záložce `Visual` klikněte na `Add layer`, vyberte `Ring` a zase hrajte klávesou `A`. Kruh se hýbe, protože jeho tvar určuje spektrum zvuku, tedy to, jak silné jsou v něm jednotlivé frekvence.
3. **Hotová skladba:** tlačítkem `Open` vpravo nahoře v okně otevřete `assets/songs/sanctified.json`. Potom na záložce `Song` přepněte `Mode` na `Song` a stiskněte mezerník. Uslyšíte naši instrumentální verzi Sanctified od Nine Inch Nails. Otevřená skladba nahradí tu, na které právě pracujete. Pokud si svou práci chcete nechat, nejdřív ji uložte tlačítkem `Save`.

## Co je v balíčku

- `main.py` spouští program
- `requirements.txt` je seznam knihoven
- `sirens/` je kód, přímo v něm je skladba a její ukládání
  - `audio/` zvuk
  - `visual/` obraz
  - `ui/` okno a ovládání
- `assets/songs/` hotové skladby
- `assets/presets/` uložené zvuky podle druhu nástroje

## Ovládání

| Ovládání | Co dělá |
|---|---|
| `A S D F G H J K L` | Bílé klávesy piana, černé nad nimi |
| `X`, `C` | O oktávu níž, výš |
| Mezerník | Spustí a zastaví přehrávání |
| `Mode` | `Loop` hraje pattern dokola, `Song` celou skladbu |
| `Keys` na `Hold` (záložka `Sound`) | Tón zní do dalšího stisku |
| Dvojklik na slider | Vrátí výchozí hodnotu |
| Klik na číslo u slideru | Hodnotu můžete zapsat |
| Klik a tažení v patternu | Klikem notu přidáte, a když přitom táhnete, bude delší. Klik na hotovou notu ji smaže. |
| Pruh `Vel` pod notami | Nastaví sílu not |
| Klik do časové osy | Vloží nebo smaže pattern |
| Písmeno `M` u stopy na časové ose | Kliknutím na něj stopu ztlumíte. Stopa je řádek s jedním nástrojem. |
| `Save`/`Open` v hlavičce | Uloží a otevře celou skladbu |
| `Save`/`Load` v oddílu `Preset` | Uloží a načte jeden zvuk |
| `Esc` | Zavře obraz přes celou obrazovku |

Program vaši práci průběžně ukládá, takže příště pokračujete tam, kde jste skončili.
