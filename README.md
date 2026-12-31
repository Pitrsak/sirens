# Sirens

Aplikace, ve které si vytvoříte vlastní zvuky, složíte z nich skladbu a přidáte k ní vizuální doprovod, který na zvuk reaguje.

## Instalace a spuštění

Vyžaduje 64bitový Python 3.13.

macOS (Terminal):

```bash
python3.13 -m venv .venv
.venv/bin/python -m pip install -i https://service.iim.cz/devpi/root/mm1 -r requirements.txt
.venv/bin/python main.py
```

Windows (PowerShell):

```powershell
py -3.13 -m venv .venv
.venv\Scripts\python -m pip install -i https://service.iim.cz/devpi/root/mm1 -r requirements.txt
.venv\Scripts\python main.py
```

## Ukázka

1. Tlačítkem `Open` otevřete `assets/songs/sanctified.json`.
2. V záložce `Song` přepněte `Mode` na `Song`.
3. V záložce `Visual` přidejte tlačítkem `Add layer` vrstvu `Ring`.
4. Stiskněte mezerník.

## Ovládání

| Ovládání | Funkce |
|---|---|
| `A S D F G H J K L` | Bílé klávesy piana, černé jsou v řadě nad nimi |
| `X`, `C` | O oktávu níž, výš |
| Mezerník | Spustí a zastaví přehrávání |
| Dvojklik na slider | Vrátí výchozí hodnotu |
| `Fullscreen`, `Esc` | Zapne a vypne zobrazení přes celou obrazovku |

## Struktura

```
main.py             spuštění aplikace
requirements.txt    potřebné knihovny
sirens/             kód aplikace
  audio/            bloky zvuku, přehrávání a analýza
  visual/           vrstvy obrazu
  ui/               okno, záložky a slidery
assets/
  songs/            ukázkové skladby
  presets/          připravené hudební nástroje
```
