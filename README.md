# CodeClarity

**Real-time code readability analysis using NLP features + AI semantic validation**

CodeClarity is a Visual Studio Code extension that analyzes your source code for readability, maintainability, and code quality. It uses natural language processing-inspired features combined with optional AI to provide intelligent feedback on code comments, naming conventions, and lexical consistency.

## Features

- 🎯 **Real-time Analysis**: Automatic analysis on file open and save
- 🤖 **AI-Powered Semantic Analysis**: Optional AI validation that code logic matches comments and variable names (requires OpenAI API key)
- 🔍 **Multi-language Support**: Python, JavaScript, TypeScript, Java, C, C++, and PHP
- 📊 **Comprehensive Scoring**:
  - Comment Quality (coverage, readability, specificity)
  - Naming Quality (dictionary coverage, abbreviations, length)
  - Lexical Consistency (identifier-comment correlation)
  - **NEW: AI Semantic Alignment** (comment accuracy, naming match, logic alignment)
- 💡 **Smart Diagnostics**: Contextual warnings for abbreviations, short/long names, and more
- 📈 **Visual Dashboard**: Beautiful interface showing readability metrics
- ⚡ **Works Offline** or with AI (your choice)

## What's New: AI Semantic Analysis

CodeClarity can now use AI to detect if:

- ✅ Comments accurately describe what the code does
- ✅ Variable/function names match their actual purpose
- ✅ The code logic aligns with documentation

[Read AI_SETUP.md](AI_SETUP.md) to enable AI analysis (5 minute setup).

## Requirements

- **Python 3.6+** must be installed and available in your system PATH
- VS Code 1.80.0 or higher
- _Optional_: OpenAI API key for AI-powered semantic analysis

Verify Python installation with:

```bash
python3 --version
# or
python --version
```

## Installation & Setup

### 1. Install dependencies

```bash
cd codeclarity
npm install
```

### 2. Compile TypeScript

```bash
npm run compile
```

### 3. Launch extension in debug mode

Press **F5** or run:

```bash
npm run watch
```

Then VS Code opens a new window with the extension loaded. Open any Python, JavaScript, TypeScript, Java, C, C++, or PHP file to see analysis in action.

## How It Works

### Architecture

The extension uses a **TypeScript/Node.js frontend** (VS Code extension) communicating with a **Python backend** (analysis engine):

1. **VS Code Extension** (`src/extension.ts`)
   - Monitors file open/save events
   - Spawns Python analyzer subprocess
   - Displays diagnostics and status bar
   - Shows dashboard webview

2. **Python Analyzer** (`server/analyzer.py`)
   - Reads JSON from stdin with source code
   - Extracts comments (language-aware regex)
   - Extracts identifiers (function/class/variable names)
   - Calculates readability metrics
   - Outputs JSON with scores and diagnostics

### Analysis Metrics

#### 1. Comment Coverage

Percentage of non-empty lines containing comments.

#### 2. Flesch Reading Ease

Readability score of comment text (0-100) based on words per sentence and syllables per word.

#### 3. Comment Specificity

Measures whether comments add context or merely restate the code.

#### 4. Dictionary Coverage

Percentage of identifier tokens found in a curated 300+ word English dictionary.

#### 5. Abbreviation Ratio

Percentage of identifier tokens that are 1-2 characters (like `x`, `cmr`, `tp`).

#### 6. Identifier Length

Flags names shorter than 3 characters or longer than 30 characters.

#### 7. Lexical Consistency

Overlap between words in identifiers and comments within a code block.

### Scoring Model

**Component Scores** (0-100 each):

- `comment_score = 0.4 × coverage + 0.4 × flesch + 0.2 × specificity`
- `naming_score = 0.5 × dictionary + 0.3 × (100 - abbreviations) + 0.2 × length`
- `consistency_score = lexical_overlap`

**Overall Score** (0-100):

- `overall_score = 0.30 × comment + 0.40 × naming + 0.30 × consistency`

## Usage

### View Analysis

1. Open a supported code file
2. Analysis runs automatically on open and save
3. Diagnostics appear in VS Code's Problems panel
4. Status bar shows score at bottom right (click for dashboard)

### Commands

- **CodeClarity: Analyse Now** (`codeclarity.analyseNow`)
  Manually trigger analysis on current file

- **CodeClarity: Show Readability Dashboard** (`codeclarity.showDashboard`)
  Open the visual dashboard with detailed metrics

### Status Bar

The status bar indicator shows your **overall score** with color coding:

- 🔴 Red: Score < 40% (needs improvement)
- 🟡 Yellow: Score 40-70% (moderate)
- 🟢 Green: Score > 70% (excellent)

### Diagnostics

Hover over underlined identifiers for specific recommendations:

- **Warning**: Abbreviations and unclear naming
- **Info**: Length violations or low specificity

## Supported Languages

| Language   | Detection | Comment Support         | Identifier Extraction                |
| ---------- | --------- | ----------------------- | ------------------------------------ |
| Python     | ✓         | `#` and `"""` quotes    | `def`, `class`, assignments          |
| JavaScript | ✓         | `//` and `/* */`        | `function`, `const/let/var`, `class` |
| TypeScript | ✓         | `//` and `/* */`        | `function`, `const/let/var`, `class` |
| Java       | ✓         | `//`, `/* */`, `/** */` | Methods, classes, variables          |
| C          | ✓         | `//` and `/* */`        | Function pointers, variables         |
| C++        | ✓         | `//` and `/* */`        | Classes, functions, variables        |
| PHP        | ✓         | `//`, `#`, `/* */`      | `function`, `$variables`, `class`    |

## Troubleshooting

### "CodeClarity requires Python 3 to be installed"

- Ensure Python 3.6+ is installed
- Add Python to your system PATH
- Verify with `python3 --version` or `python --version`
- Restart VS Code after installing Python

### Analysis not triggered automatically

- Try the **CodeClarity: Analyse Now** command
- Ensure the file is saved (analysis triggers on save)
- Check that the file language is supported

### Large files analysis is slow

- Analysis works on file save, not in real-time
- Consider splitting very large files

## Extension Development

### Project Structure

```
codeclarity/
├── package.json           # Extension manifest
├── tsconfig.json          # TypeScript config
├── src/
│   └── extension.ts       # Main extension code
├── server/
│   └── analyzer.py        # Python analyzer backend
└── README.md              # This file
```

### Building

```bash
# Install dependencies
npm install

# Compile TypeScript
npm run compile

# Watch mode (auto-recompile)
npm run watch
```

### Testing in VS Code

1. Open VS Code with the folder
2. Press **F5** to launch the extension in a new window
3. Open test files to see analysis in action
4. Use the Console tab (Ctrl+`) to view logs

### Modifying the Analyzer

Edit `server/analyzer.py` to customize:

- Comment extraction (regex patterns)
- Identifier detection (naming conventions)
- Scoring weights and thresholds
- Diagnostic messages and suggestions

Then save and re-test in debug window.

## Performance

- Analysis: ~100-500ms per file (depends on file size and Python startup)
- Dashboard: Instant rendering once analysis is cached
- Diagnostics: Updated in real-time on document events
- Memory: Minimal; Python subprocess exits after each analysis

## Known Limitations

1. Very large files (10K+ lines) may take longer to analyze
2. Comment-to-identifier matching is simplified (assumes sequential positioning)
3. Lexical consistency is approximate (block-level, not function-level)
4. Multi-line identifier patterns detected with basic regex

## Future Enhancements

- [ ] Per-function analysis and visualization
- [ ] Configurable scoring weights
- [ ] Custom dictionary import
- [ ] Language-specific style checks
- [ ] Integration with popular linters (ESLint, Pylint, etc.)
- [ ] Historical trend tracking
- [ ] Team code review dashboard

## License

MIT

## Support

For issues, bugs, or feature requests, visit:
https://github.com/yourusername/codeclarity

---

**Happy coding with clarity!** ✨
