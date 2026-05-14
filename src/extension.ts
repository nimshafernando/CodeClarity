import * as vscode from 'vscode';
import * as path from 'path';
import * as cp from 'child_process';
import * as fs from 'fs';

interface AnalysisResult {
    overall_score: number;
    comment_score: number;
    naming_score: number;
    consistency_score: number;
    language_detected: string;
    diagnostics: Array<{
        line: number;
        col_start: number;
        col_end: number;
        message: string;
        severity: 'error' | 'warning' | 'information';
        type: string;
    }>;
    suggestions: string[];
    naming_issues?: {
        abbreviations: string[];
        short_names: string[];
        non_dictionary_words: string[];
    };
    comment_analysis?: {
        all_comments: Array<{
            comment: string;
            line: number;
            actual_code: string;
            accuracy_score: number;
            is_correct: boolean;
            reason: string;
        }>;
        correct_count: number;
        incorrect_count: number;
        overall_quality: number;
    };
    scope_comment_analysis?: {
        scope_mismatches: Array<{
            comment: string;
            comment_line: number;
            block_type: string;
            block_name: string;
            block_start_line: number;
            block_end_line: number;
            accuracy_score: number;
            is_correct: boolean;
            block_summary: string;
            reason: string;
        }>;
        correct_count: number;
        incorrect_count: number;
        total_issues: number;
    };
    ai_analysis?: {
        comment_accuracy: number;
        naming_quality: number;
        logic_alignment: number;
        semantic_issues: string[];
        naming_mismatches: string[];
    };
    error?: string;
}

let diagnosticCollection: vscode.DiagnosticCollection;
let statusBarItem: vscode.StatusBarItem;
let lastAnalysisResult: AnalysisResult | null = null;
let lastAnalyzedDocumentUri: vscode.Uri | null = null;
let dashboardPanel: vscode.WebviewPanel | null = null;
let extensionPath: string = '';
let changeTimeout: NodeJS.Timeout | null = null;

export function activate(context: vscode.ExtensionContext) {
    console.log('CodeClarity extension activated');
    extensionPath = context.extensionPath;

    // Create diagnostic collection
    diagnosticCollection = vscode.languages.createDiagnosticCollection('codeclarity');
    context.subscriptions.push(diagnosticCollection);

    // Create status bar item
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'codeclarity.showDashboard';
    statusBarItem.text = '$(eye) CodeClarity';
    statusBarItem.tooltip = 'Open CodeClarity readability dashboard';
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);

    // Register commands
    context.subscriptions.push(
        vscode.commands.registerCommand('codeclarity.analyseNow', () => analyzeCurrentDocument())
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('codeclarity.showDashboard', () => showDashboard(context))
    );

    // Listen to document open event (analysis only; no dashboard popup)
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument((doc) => {
            if (isSupportedLanguage(doc.languageId)) {
                console.log('CodeClarity: File opened, analyzing...');
                analyzeDocument(doc);
            }
        })
    );

    // Listen to document save event
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument((doc) => {
            if (isSupportedLanguage(doc.languageId)) {
                console.log('CodeClarity: File saved, re-analyzing...');
                analyzeDocument(doc);
            }
        })
    );

    // Listen to document change event (real-time analysis)
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument((event) => {
            if (isSupportedLanguage(event.document.languageId)) {
                // Debounce to avoid too many analyses
                if (changeTimeout) {
                    clearTimeout(changeTimeout);
                }
                changeTimeout = setTimeout(() => {
                    console.log('CodeClarity: File changed, re-analyzing...');
                    analyzeDocument(event.document);
                }, 500);
            }
        })
    );

    // Listen to editor change (switching between files)
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            if (editor && isSupportedLanguage(editor.document.languageId)) {
                console.log('CodeClarity: Switched file, analyzing...');
                analyzeDocument(editor.document);
            } else {
                // If no supported editor is active, avoid showing stale score
                updateStatusBar(0);
            }
        })
    );

    if (vscode.window.activeTextEditor) {
        const doc = vscode.window.activeTextEditor.document;
        if (isSupportedLanguage(doc.languageId)) {
            analyzeDocument(doc);
        }
    }
}

function isSupportedLanguage(languageId: string): boolean {
    const supported = ['python', 'javascript', 'typescript', 'java', 'c', 'cpp', 'php'];
    return supported.includes(languageId);
}

function analyzeCurrentDocument() {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isSupportedLanguage(editor.document.languageId)) {
        vscode.window.showWarningMessage('CodeClarity: No supported document is active.');
        return;
    }
    analyzeDocument(editor.document);
}

async function analyzeDocument(document: vscode.TextDocument) {
    const code = document.getText();
    const language = mapLanguageId(document.languageId);
    const filePath = document.fileName;

    if (code.trim().length === 0) {
        // Empty files should always show 0% instead of reusing previous result
        const emptyResult = createEmptyResult();
        emptyResult.language_detected = language;
        lastAnalysisResult = emptyResult;
        lastAnalyzedDocumentUri = document.uri;
        diagnosticCollection.set(document.uri, []);
        updateStatusBar(0);
        return;
    }

    try {
        console.log(`CodeClarity: Analyzing ${mapLanguageId(document.languageId)} file...`);
        const result = await runPythonAnalyzer(code, language, filePath);

        if (result.error) {
            console.error(`CodeClarity analysis error: ${result.error}`);
            updateStatusBar(null);
            return;
        }

        lastAnalysisResult = result;
        lastAnalyzedDocumentUri = document.uri;
        console.log(`CodeClarity: Analysis complete. Score: ${Math.round(result.overall_score)}/100`);

        // Update diagnostics
        const diagnostics: vscode.Diagnostic[] = result.diagnostics.map(diag => {
            const line = Math.max(0, diag.line - 1); // Convert to 0-based
            const range = new vscode.Range(
                new vscode.Position(line, diag.col_start),
                new vscode.Position(line, diag.col_end)
            );

            const severity = diag.severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : diag.severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;

            const diagnostic = new vscode.Diagnostic(range, diag.message, severity);
            diagnostic.source = 'CodeClarity';
            diagnostic.code = diag.type;
            return diagnostic;
        });

        diagnosticCollection.set(document.uri, diagnostics);

        // Update status bar
        updateStatusBar(result.overall_score);

        // Silent analysis - no popup notifications
        // Status bar shows the score for users who want to see it

    } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        console.error('CodeClarity analysis failed:', errorMsg);
        updateStatusBar(null);
    }
}

function mapLanguageId(languageId: string): string {
    const mapping: { [key: string]: string } = {
        'python': 'python',
        'javascript': 'javascript',
        'typescript': 'typescript',
        'java': 'java',
        'c': 'c',
        'cpp': 'cpp',
        'php': 'php'
    };
    return mapping[languageId] || 'python';
}

function runPythonAnalyzer(code: string, language: string, filename: string): Promise<AnalysisResult> {
    return new Promise((resolve, reject) => {
        const analyzerPath = path.join(extensionPath, 'server', 'analyzer.py');
        const analyzerAbsPath = path.resolve(analyzerPath);

        if (!fs.existsSync(analyzerAbsPath)) {
            reject(new Error(`Analyzer script not found at ${analyzerAbsPath}`));
            return;
        }

        // Try python3 first, fallback to python
        let pythonCmd = 'python3';

        const input = JSON.stringify({
            code: code,
            language: language,
            filename: filename
        });

        let proc = cp.spawn(pythonCmd, [analyzerAbsPath], {
            stdio: ['pipe', 'pipe', 'pipe']
        });

        let stdout = '';
        let stderr = '';

        proc.stdout!.on('data', (data: Buffer) => {
            stdout += data.toString();
        });

        proc.stderr!.on('data', (data: Buffer) => {
            stderr += data.toString();
        });

        proc.on('error', (err: Error) => {
            if (pythonCmd === 'python3') {
                // Retry with python
                pythonCmd = 'python';
                proc = cp.spawn(pythonCmd, [analyzerAbsPath], {
                    stdio: ['pipe', 'pipe', 'pipe']
                });

                stdout = '';
                stderr = '';

                proc.stdout!.on('data', (data: Buffer) => {
                    stdout += data.toString();
                });

                proc.stderr!.on('data', (data: Buffer) => {
                    stderr += data.toString();
                });

                proc.on('error', (fallbackErr: Error) => {
                    reject(new Error(`CodeClarity requires Python 3 to be installed and available in PATH`));
                });

                proc.on('close', (code: number | null) => {
                    processOutput(code, stdout, stderr, resolve, reject);
                });

                proc.stdin!.write(input);
                proc.stdin!.end();
            } else {
                reject(new Error(`CodeClarity requires Python 3 to be installed and available in PATH`));
            }
        });

        proc.on('close', (code: number | null) => {
            processOutput(code, stdout, stderr, resolve, reject);
        });

        proc.stdin!.write(input);
        proc.stdin!.end();
    });
}

function processOutput(
    exitCode: number | null,
    stdout: string,
    stderr: string,
    resolve: (value: AnalysisResult) => void,
    reject: (reason?: any) => void
) {
    if (exitCode !== 0 && stderr) {
        console.error(`CodeClarity Python error (exit code ${exitCode}):`, stderr);
        try {
            const errorData = JSON.parse(stderr);
            if (errorData.error) {
                resolve({ ...createEmptyResult(), error: errorData.error });
                return;
            }
        } catch {
            // Not JSON, continue
        }

        reject(new Error(`Python error: ${stderr}`));
        return;
    }

    if (!stdout) {
        console.error('CodeClarity: No output from analyzer');
        reject(new Error('No output from analyzer'));
        return;
    }

    try {
        const result = JSON.parse(stdout) as AnalysisResult;
        console.log(`CodeClarity: Python analyzer returned score ${Math.round(result.overall_score)}`);
        resolve(result);
    } catch (err) {
        console.error('CodeClarity: Failed to parse analyzer output:', err);
        reject(new Error(`Failed to parse analyzer output: ${err}`));
    }
}

function createEmptyResult(): AnalysisResult {
    return {
        overall_score: 0,
        comment_score: 0,
        naming_score: 0,
        consistency_score: 0,
        language_detected: 'unknown',
        diagnostics: [],
        suggestions: []
    };
}

function updateStatusBar(score: number | null) {
    if (score === null) {
        statusBarItem.text = '$(eye) CodeClarity: Loading...';
        statusBarItem.color = undefined;
    } else {
        const editor = vscode.window.activeTextEditor;
        const filename = editor ? path.basename(editor.document.fileName) : 'File';

        // Create beautiful emoji progress bar (5 segments)
        const filledSegments = Math.round((score / 100) * 5);
        const emptySegments = 5 - filledSegments;

        // Use emoji blocks with color coding
        let barEmoji = '';
        if (score >= 80) {
            barEmoji = '🟩'.repeat(filledSegments) + '🟦'.repeat(emptySegments);
        } else if (score >= 60) {
            barEmoji = '🟨'.repeat(filledSegments) + '🟦'.repeat(emptySegments);
        } else if (score >= 40) {
            barEmoji = '🟧'.repeat(filledSegments) + '🟦'.repeat(emptySegments);
        } else {
            barEmoji = '🟥'.repeat(filledSegments) + '🟦'.repeat(emptySegments);
        }

        statusBarItem.text = `$(eye) ${filename} ${barEmoji} ${Math.round(score)}%`;

        if (score < 40) {
            statusBarItem.color = '#f44747'; // Red
        } else if (score < 70) {
            statusBarItem.color = '#dcdcaa'; // Yellow
        } else {
            statusBarItem.color = '#4ec994'; // Green
        }
    }
}

function generateDashboardHTML(result: AnalysisResult): string {
    const htmlContent = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>CodeClarity — Dashboard</title>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Syne:wght@400;600;700;800&display=swap" rel="stylesheet" />
          <style>
            *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

            :root {
              --bg-base:     #0d1117;
              --bg-surface:  #161b22;
              --bg-raised:   #1c2128;
              --border:      #21262d;
              --border-soft: #30363d;
              --text-primary:   #e6edf3;
              --text-secondary: #8b949e;
              --text-muted:     #6e7681;
              --accent-blue:    #58a6ff;
              --accent-blue-2:  #79c0ff;
              --accent-green:   #3fb950;
              --accent-orange:  #f0883e;
              --accent-red:     #f85149;
              --accent-yellow:  #e3b341;
              --red-bg:   #3d1d1d;
              --red-border: rgba(248,81,73,0.2);
              --orange-bg: #2d1f0d;
              --blue-bg:  #1c2d3f;
              --blue-border: rgba(88,166,255,0.2);
              --green-bg: #1a2f1a;
              --green-border: rgba(63,185,80,0.2);
            }

            html, body {
              background: var(--bg-base);
              color: var(--text-primary);
              font-family: 'JetBrains Mono', monospace;
              font-size: 13px;
              min-height: 100vh;
            }

            /* ─── SCROLLBAR ─── */
            ::-webkit-scrollbar { width: 6px; }
            ::-webkit-scrollbar-track { background: var(--bg-base); }
            ::-webkit-scrollbar-thumb { background: var(--border-soft); border-radius: 3px; }

            /* ─── HEADER ─── */
            header {
              position: sticky; top: 0; z-index: 10;
              background: var(--bg-surface);
              border-bottom: 1px solid var(--border);
              padding: 12px 24px;
              display: flex; align-items: center; justify-content: space-between;
            }

            .logo {
              display: flex; align-items: center; gap: 10px;
            }

            .logo-icon {
              width: 30px; height: 30px;
              background: linear-gradient(135deg, #58a6ff, #79c0ff);
              border-radius: 7px;
              display: flex; align-items: center; justify-content: center;
              font-family: 'Syne', sans-serif;
              font-size: 13px; font-weight: 800; color: #0d1117;
              flex-shrink: 0;
            }

            .logo-name {
              font-family: 'Syne', sans-serif;
              font-size: 16px; font-weight: 700; color: var(--text-primary);
              letter-spacing: 0.03em;
            }

            .lang-badge {
              background: var(--blue-bg);
              border: 1px solid var(--blue-border);
              color: var(--accent-blue);
              font-size: 10px; font-weight: 600;
              padding: 3px 8px;
              border-radius: 4px;
              letter-spacing: 0.08em;
            }

            .header-actions { display: flex; align-items: center; gap: 8px; }

            .btn-export {
              background: transparent;
              border: 1px solid var(--border-soft);
              color: var(--text-secondary);
              font-family: 'JetBrains Mono', monospace;
              font-size: 11px; font-weight: 600;
              padding: 8px 16px;
              border-radius: 6px;
              cursor: pointer;
              display: flex; align-items: center; gap: 6px;
              letter-spacing: 0.04em;
              transition: border-color 0.15s, color 0.15s, transform 0.1s;
            }
            .btn-export:hover { border-color: var(--accent-blue); color: var(--accent-blue); }
            .btn-export:active { transform: scale(0.97); }
            .btn-export svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

            .btn-reanalyze {
              background: #238636;
              border: 1px solid #2ea04355;
              color: #fff;
              font-family: 'JetBrains Mono', monospace;
              font-size: 11px; font-weight: 600;
              padding: 8px 18px;
              border-radius: 6px;
              cursor: pointer;
              display: flex; align-items: center; gap: 6px;
              letter-spacing: 0.04em;
              transition: background 0.15s, transform 0.1s;
            }
            .btn-reanalyze:hover { background: #2ea043; }
            .btn-reanalyze:active { transform: scale(0.97); }
            .btn-reanalyze svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

            /* ─── EXPORT MODAL OVERLAY ─── */
            .modal-overlay {
              display: none;
              position: fixed; inset: 0; z-index: 100;
              background: rgba(0,0,0,0.7);
              backdrop-filter: blur(4px);
              align-items: center; justify-content: center;
            }
            .modal-overlay.open { display: flex; }

            .modal {
              background: var(--bg-surface);
              border: 1px solid var(--border-soft);
              border-radius: 12px;
              width: 380px;
              max-width: calc(100vw - 32px);
              animation: modalIn 0.2s cubic-bezier(0.34,1.56,0.64,1) both;
            }

            @keyframes modalIn {
              from { opacity: 0; transform: scale(0.92) translateY(10px); }
              to   { opacity: 1; transform: scale(1) translateY(0); }
            }

            .modal-header {
              padding: 16px 18px 14px;
              border-bottom: 1px solid var(--border);
              display: flex; align-items: center; justify-content: space-between;
            }

            .modal-title {
              font-family: 'Syne', sans-serif;
              font-size: 14px; font-weight: 700; color: var(--text-primary);
              display: flex; align-items: center; gap: 8px;
            }

            .modal-title svg { width: 16px; height: 16px; stroke: var(--accent-blue); fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

            .modal-close {
              background: none; border: none; cursor: pointer;
              color: var(--text-muted); padding: 4px;
              border-radius: 4px; transition: color 0.15s, background 0.15s;
              display: flex;
            }
            .modal-close:hover { color: var(--text-primary); background: var(--bg-raised); }
            .modal-close svg { width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; }

            .modal-body { padding: 16px 18px; display: flex; flex-direction: column; gap: 10px; }

            .modal-section-label {
              font-size: 9px; color: var(--text-muted);
              letter-spacing: 0.12em; text-transform: uppercase; margin-bottom: 6px;
            }

            .export-format-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }

            .format-btn {
              background: var(--bg-raised);
              border: 1px solid var(--border);
              border-radius: 8px;
              padding: 12px 14px;
              cursor: pointer;
              display: flex; flex-direction: column; gap: 5px;
              transition: border-color 0.15s, background 0.15s;
              text-align: left;
            }
            .format-btn:hover { border-color: var(--accent-blue); background: var(--blue-bg); }
            .format-btn.selected { border-color: var(--accent-blue); background: var(--blue-bg); }

            .format-btn svg { width: 18px; height: 18px; stroke: var(--text-secondary); fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
            .format-btn.selected svg, .format-btn:hover svg { stroke: var(--accent-blue); }

            .format-name { font-size: 11px; font-weight: 600; color: var(--text-primary); }
            .format-desc { font-size: 9px; color: var(--text-muted); }

            .include-options { display: flex; flex-direction: column; gap: 6px; }

            .checkbox-row {
              display: flex; align-items: center; gap: 10px;
              font-size: 11px; color: var(--text-secondary);
              cursor: pointer; padding: 4px 0;
            }

            .checkbox-row input[type=checkbox] {
              width: 14px; height: 14px;
              accent-color: var(--accent-blue);
              cursor: pointer; flex-shrink: 0;
            }

            .modal-footer {
              padding: 12px 18px 16px;
              border-top: 1px solid var(--border);
              display: flex; align-items: center; justify-content: space-between; gap: 8px;
            }

            .export-note { font-size: 10px; color: var(--text-muted); }

            .btn-do-export {
              background: var(--accent-blue);
              border: none;
              color: #0d1117;
              font-family: 'JetBrains Mono', monospace;
              font-size: 11px; font-weight: 700;
              padding: 8px 20px;
              border-radius: 6px;
              cursor: pointer;
              display: flex; align-items: center; gap: 6px;
              letter-spacing: 0.04em;
              transition: background 0.15s, transform 0.1s;
            }
            .btn-do-export:hover { background: #79c0ff; }
            .btn-do-export:active { transform: scale(0.97); }
            .btn-do-export svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }

            /* toast */
            .toast {
              position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%) translateY(20px);
              background: var(--bg-raised); border: 1px solid var(--border-soft);
              color: var(--text-primary); font-size: 11px;
              padding: 10px 18px; border-radius: 8px;
              display: flex; align-items: center; gap: 8px;
              opacity: 0; pointer-events: none;
              transition: opacity 0.2s, transform 0.2s;
              z-index: 200; white-space: nowrap;
            }
            .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
            .toast svg { width: 14px; height: 14px; stroke: var(--accent-green); fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }

            /* ─── BODY ─── */
            main {
              max-width: 720px;
              margin: 0 auto;
              padding: 24px 24px 48px;
              display: flex; flex-direction: column; gap: 16px;
            }

            /* ─── CARD BASE ─── */
            .card {
              background: var(--bg-surface);
              border: 1px solid var(--border);
              border-radius: 10px;
              padding: 16px 18px;
            }

            .section-label {
              font-size: 9px; font-weight: 600;
              color: var(--text-muted);
              letter-spacing: 0.14em;
              text-transform: uppercase;
              padding-bottom: 10px;
              border-bottom: 1px solid var(--border);
              margin-bottom: 12px;
            }

            /* ─── SCORE HERO ─── */
            .score-hero {
              background: var(--bg-surface);
              border: 1px solid var(--border);
              border-radius: 10px;
              padding: 20px 22px;
              display: grid;
              grid-template-columns: auto 1fr;
              gap: 24px;
              align-items: center;
            }

            .score-ring-wrap {
              position: relative; width: 96px; height: 96px; flex-shrink: 0;
            }

            .score-ring-wrap svg {
              position: absolute; top: 0; left: 0;
              transform: rotate(-90deg);
            }

            .score-center {
              position: absolute; top: 50%; left: 50%;
              transform: translate(-50%, -50%);
              text-align: center;
            }

            .score-num {
              font-family: 'Syne', sans-serif;
              font-size: 26px; font-weight: 800; color: var(--text-primary);
              display: block; line-height: 1;
            }

            .score-out {
              font-size: 9px; color: var(--text-muted); letter-spacing: 0.06em;
            }

            .score-meta { min-width: 0; }

            .score-title {
              font-size: 9px; color: var(--text-muted);
              letter-spacing: 0.12em; text-transform: uppercase; margin-bottom: 4px;
            }

            .score-grade {
              font-family: 'Syne', sans-serif;
              font-size: 17px; font-weight: 700; color: var(--accent-orange);
              margin-bottom: 14px;
            }

            .bars { display: flex; flex-direction: column; gap: 7px; }

            .bar-row {
              display: grid;
              grid-template-columns: 130px 1fr 34px;
              align-items: center;
              gap: 8px;
              font-size: 10px;
            }

            .bar-name { color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

            .bar-track {
              height: 4px; background: var(--border); border-radius: 2px; overflow: hidden;
            }

            .bar-fill {
              height: 100%; border-radius: 2px;
            }

            .bar-val { color: var(--text-primary); text-align: right; font-size: 10px; }

            /* ─── ISSUE CARDS ─── */
            .mismatch-tag {
              display: inline-block;
              background: var(--red-bg);
              border: 1px solid var(--red-border);
              color: var(--accent-red);
              font-size: 11px; font-weight: 500;
              padding: 3px 9px;
              border-radius: 4px;
              margin-bottom: 7px;
            }

            .issue-text { font-size: 11px; color: var(--text-secondary); line-height: 1.6; }
            .issue-text strong { color: var(--text-primary); font-weight: 500; }

            .word-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }

            .chip {
              background: var(--blue-bg);
              border: 1px solid var(--blue-border);
              color: var(--accent-blue-2);
              font-size: 10px; padding: 3px 9px;
              border-radius: 4px;
            }

            /* ─── COMMENT CHECKER ─── */
            .comment-header {
              display: flex; align-items: center; justify-content: space-between;
              margin-bottom: 12px;
            }

            .quality-meta { font-size: 10px; color: var(--text-muted); }
            .quality-meta span { color: var(--accent-orange); font-weight: 600; }

            .comment-entry {
              border-left: 2px solid var(--border);
              padding-left: 12px;
              margin-bottom: 12px;
            }
            .comment-entry:last-child { margin-bottom: 0; }
            .comment-entry.mismatch { border-left-color: var(--accent-red); }
            .comment-entry.ok { border-left-color: var(--accent-green); }

            .comment-fn {
              display: flex; align-items: center; justify-content: space-between;
              margin-bottom: 5px;
            }

            .fn-name { font-size: 11px; color: var(--accent-blue-2); }
            .fn-line { font-size: 10px; color: var(--accent-orange); margin-left: 6px; }

            .badge {
              font-size: 9px; font-weight: 700; letter-spacing: 0.08em;
              padding: 2px 7px; border-radius: 3px;
            }
            .badge-red   { background: var(--red-bg);   border: 1px solid var(--red-border);   color: var(--accent-red); }
            .badge-green { background: var(--green-bg);  border: 1px solid var(--green-border); color: var(--accent-green); }

            .comment-body { font-size: 10px; color: var(--text-muted); line-height: 1.6; }
            .comment-body em { color: var(--accent-yellow); font-style: normal; font-weight: 500; }

            /* ─── SCOPE BLOCK ─── */
            .scope-card {
              background: #13191f;
              border: 1px solid var(--border);
              border-left: 3px solid var(--accent-orange);
              border-radius: 10px;
              padding: 16px 18px;
            }

            .scope-header {
              display: flex; align-items: center; gap: 8px;
              margin-bottom: 12px;
            }

            .scope-dot {
              width: 7px; height: 7px; border-radius: 50%;
              background: var(--accent-orange); flex-shrink: 0;
            }

            .scope-title {
              font-size: 9px; color: var(--text-muted);
              letter-spacing: 0.12em; text-transform: uppercase;
            }

            .scope-meta { font-size: 10px; color: var(--text-muted); margin-left: auto; }
            .scope-meta span { color: var(--accent-blue); }

            /* ─── SUGGESTIONS ─── */
            .suggestion-row {
              display: flex; align-items: flex-start; gap: 10px;
              padding: 8px 0;
              border-bottom: 1px solid var(--border);
              font-size: 11px; color: var(--text-secondary); line-height: 1.6;
            }
            .suggestion-row:last-child { border-bottom: none; padding-bottom: 0; }
            .suggestion-row:first-child { padding-top: 0; }

            .s-bullet {
              width: 5px; height: 5px; border-radius: 50%;
              background: var(--accent-blue); flex-shrink: 0; margin-top: 5px;
            }

            .code-ref { color: var(--accent-blue-2); }

            /* ─── FOOTER ─── */
            footer {
              text-align: center; padding: 16px;
              font-size: 10px; color: var(--text-muted); letter-spacing: 0.06em;
              border-top: 1px solid var(--border);
            }

            /* ─── ANIMATIONS ─── */
            @keyframes fillBar {
              from { width: 0; }
            }

            .bar-fill { animation: fillBar 0.8s cubic-bezier(0.25,1,0.5,1) both; }
            .bar-fill:nth-child(1) { animation-delay: 0.05s; }
            .bar-fill:nth-child(2) { animation-delay: 0.12s; }
            .bar-fill:nth-child(3) { animation-delay: 0.19s; }
            .bar-fill:nth-child(4) { animation-delay: 0.26s; }
            .bar-fill:nth-child(5) { animation-delay: 0.33s; }

            @keyframes dashDraw {
              from { stroke-dashoffset: 302; }
            }
            .ring-progress { animation: dashDraw 1s cubic-bezier(0.25,1,0.5,1) both 0.1s; }

            @keyframes fadeUp {
              from { opacity: 0; transform: translateY(10px); }
              to   { opacity: 1; transform: translateY(0); }
            }

            main > * {
              animation: fadeUp 0.4s ease both;
            }
            main > *:nth-child(1) { animation-delay: 0.05s; }
            main > *:nth-child(2) { animation-delay: 0.12s; }
            main > *:nth-child(3) { animation-delay: 0.18s; }
            main > *:nth-child(4) { animation-delay: 0.24s; }
            main > *:nth-child(5) { animation-delay: 0.30s; }
            main > *:nth-child(6) { animation-delay: 0.36s; }
            main > *:nth-child(7) { animation-delay: 0.42s; }
          </style>
        </head>
        <body>

          <header>
            <div class="logo">
              <div class="logo-icon">CC</div>
              <span class="logo-name">CodeClarity</span>
              <span class="lang-badge">${result.language_detected.toUpperCase()}</span>
            </div>
            <div class="header-actions">
              <button class="btn-export" onclick="openExportModal()">
                <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                Export Report
              </button>
              <button class="btn-reanalyze" onclick="reanalyze()">
                <svg viewBox="0 0 24 24">
                  <polyline points="23 4 23 10 17 10"/>
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
                </svg>
                Re-Analyze
              </button>
            </div>
          </header>

          <!-- EXPORT MODAL -->
          <div class="modal-overlay" id="exportModal" onclick="if(event.target===this)closeExportModal()">
            <div class="modal">
              <div class="modal-header">
                <div class="modal-title">
                  <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                  Export Report
                </div>
                <button class="modal-close" onclick="closeExportModal()">
                  <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
              <div class="modal-body">
                <div>
                  <div class="modal-section-label">Format</div>
                  <div class="export-format-grid">
                    <button class="format-btn selected" id="fmt-json" onclick="selectFormat('json')">
                      <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>
                      <span class="format-name">JSON</span>
                      <span class="format-desc">Machine-readable</span>
                    </button>
                    <button class="format-btn" id="fmt-md" onclick="selectFormat('md')">
                      <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/></svg>
                      <span class="format-name">Markdown</span>
                      <span class="format-desc">Human-readable</span>
                    </button>
                    <button class="format-btn" id="fmt-html" onclick="selectFormat('html')">
                      <svg viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                      <span class="format-name">HTML</span>
                      <span class="format-desc">Full styled report</span>
                    </button>
                    <button class="format-btn" id="fmt-txt" onclick="selectFormat('txt')">
                      <svg viewBox="0 0 24 24"><line x1="17" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="17" y1="18" x2="3" y2="18"/></svg>
                      <span class="format-name">Plain Text</span>
                      <span class="format-desc">Simple .txt file</span>
                    </button>
                  </div>
                </div>
                <div>
                  <div class="modal-section-label">Include in Report</div>
                  <div class="include-options">
                    <label class="checkbox-row"><input type="checkbox" id="inc-scores" checked> Score breakdown &amp; metrics</label>
                    <label class="checkbox-row"><input type="checkbox" id="inc-issues" checked> Naming issues &amp; mismatches</label>
                    <label class="checkbox-row"><input type="checkbox" id="inc-comments" checked> Comment checker results</label>
                    <label class="checkbox-row"><input type="checkbox" id="inc-scope" checked> Scope-aware analysis</label>
                    <label class="checkbox-row"><input type="checkbox" id="inc-suggestions" checked> Improvement suggestions</label>
                  </div>
                </div>
              </div>
              <div class="modal-footer">
                <span class="export-note" id="export-note">codeclarity_report.json</span>
                <button class="btn-do-export" onclick="doExport()">
                  <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  Download
                </button>
              </div>
            </div>
          </div>

          <!-- TOAST -->
          <div class="toast" id="toast">
            <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            <span id="toast-msg">Report exported successfully!</span>
          </div>

          <main>

            <!-- SCORE HERO -->
            <div class="score-hero">
              <div class="score-ring-wrap">
                <svg width="96" height="96" viewBox="0 0 96 96">
                  <circle cx="48" cy="48" r="40" fill="none" stroke="#21262d" stroke-width="7"/>
                  <circle class="ring-progress" cx="48" cy="48" r="40" fill="none"
                    stroke="#f0883e" stroke-width="7"
                    stroke-dasharray="251" stroke-dashoffset="${251 - (251 * Math.min(100, result.overall_score) / 100)}"
                    stroke-linecap="round"/>
                </svg>
                <div class="score-center">
                  <span class="score-num">${result.overall_score.toFixed(0)}</span>
                  <span class="score-out">/100</span>
                </div>
              </div>
              <div class="score-meta">
                <div class="score-title">Overall Readability Score</div>
                <div class="score-grade">${result.overall_score >= 80 ? 'Excellent' : result.overall_score >= 70 ? 'Good' : result.overall_score >= 60 ? 'Fair' : 'Needs Improvement'}</div>
                <div class="bars">
                  <div class="bar-row">
                    <span class="bar-name">Comment Quality</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, result.comment_score)}%;background:#58a6ff;"></div></div>
                    <span class="bar-val">${result.comment_score.toFixed(1)}</span>
                  </div>
                  <div class="bar-row">
                    <span class="bar-name">Naming Quality</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, result.naming_score)}%;background:#3fb950;"></div></div>
                    <span class="bar-val">${result.naming_score.toFixed(1)}</span>
                  </div>
                  <div class="bar-row">
                    <span class="bar-name">Lexical Consistency</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, result.consistency_score)}%;background:#79c0ff;"></div></div>
                    <span class="bar-val">${result.consistency_score.toFixed(1)}</span>
                  </div>
                  ${result.ai_analysis ? `
                  <div class="bar-row">
                    <span class="bar-name">Comment Accuracy</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, result.ai_analysis.comment_accuracy)}%;background:#3fb950;"></div></div>
                    <span class="bar-val">${result.ai_analysis.comment_accuracy}</span>
                  </div>
                  <div class="bar-row">
                    <span class="bar-name">Logic Alignment</span>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, result.ai_analysis.logic_alignment)}%;background:#3fb950;"></div></div>
                    <span class="bar-val">${result.ai_analysis.logic_alignment}</span>
                  </div>
                  ` : ''}
                </div>
              </div>
            </div>

            ${result.ai_analysis && result.ai_analysis.naming_mismatches && result.ai_analysis.naming_mismatches.length > 0 ? `
            <!-- NAMING MISMATCH -->
            <div class="card">
              <div class="section-label">Naming Mismatches Detected</div>
              ${result.ai_analysis.naming_mismatches.map(name => `<span class="mismatch-tag">${name}</span>`).join('')}
              <p class="issue-text">This name does not match the actual code logic. <strong>Consider renaming.</strong></p>
            </div>
            ` : ''}

            ${result.naming_issues && result.naming_issues.non_dictionary_words && result.naming_issues.non_dictionary_words.length > 0 ? `
            <!-- NON-DICTIONARY WORDS -->
            <div class="card">
              <div class="section-label">Naming Issues Found &mdash; Non-Dictionary Words (${result.naming_issues.non_dictionary_words.length})</div>
              <div class="word-chips">
                ${result.naming_issues.non_dictionary_words.slice(0, 10).map(name => `<span class="chip">${name}</span>`).join('')}
              </div>
            </div>
            ` : ''}

            ${result.comment_analysis ? `
            <!-- COMMENT CHECKER -->
            <div class="card">
              <div class="comment-header">
                <div class="section-label" style="margin-bottom:0;padding-bottom:0;border:none;">Comment Checker</div>
                <div class="quality-meta">Overall Quality: <span>${result.comment_analysis.overall_quality}%</span> &nbsp;&middot;&nbsp; Correct: ${result.comment_analysis.correct_count} &nbsp;&middot;&nbsp; Incorrect: ${result.comment_analysis.incorrect_count}</div>
              </div>
              <div style="margin-top:12px;">
                ${result.comment_analysis.all_comments && result.comment_analysis.all_comments.length > 0 ? result.comment_analysis.all_comments.map(item => `
                <div class="comment-entry ${item.is_correct ? 'ok' : 'mismatch'}">
                  <div class="comment-fn">
                    <span class="fn-name">"${item.comment}" <span class="fn-line">ln ${item.line}</span></span>
                    <span class="badge ${item.is_correct ? 'badge-green' : 'badge-red'}">${item.is_correct ? 'CORRECT' : 'MISMATCH'}</span>
                  </div>
                  <p class="comment-body">
                    Code actually does: <em>${item.actual_code}</em><br>
                    ${item.reason}
                  </p>
                </div>
                `).join('') : '<div style="color: #666; font-size: 12px;">No comments analyzed</div>'}
              </div>
            </div>
            ` : ''}

            ${result.scope_comment_analysis && result.scope_comment_analysis.scope_mismatches && result.scope_comment_analysis.scope_mismatches.length > 0 ? `
            <!-- SCOPE-AWARE -->
            <div class="scope-card">
              <div class="scope-header">
                <div class="scope-dot"></div>
                <span class="scope-title">Scope-Aware Comment Analysis</span>
                <span class="scope-meta">Correct: <span>${result.scope_comment_analysis.correct_count}</span> &nbsp;&middot;&nbsp; Mismatched: ${result.scope_comment_analysis.incorrect_count}</span>
              </div>
              ${result.scope_comment_analysis.scope_mismatches.map(item => `
              <div class="comment-entry ${item.is_correct ? 'ok' : 'mismatch'}">
                <div class="comment-fn">
                  <span class="fn-name">"${item.comment}" <span class="fn-line">ln ${item.comment_line}</span></span>
                  <span class="badge ${item.is_correct ? 'badge-green' : 'badge-red'}">${item.is_correct ? 'MATCH' : 'MISMATCH'}</span>
                </div>
                <p class="comment-body">
                  <em>— ${item.block_type} ${item.block_name} (lines ${item.block_start_line}–${item.block_end_line})</em><br>
                  Block behaviour: ${item.block_summary}<br><br>
                  ${item.reason}
                </p>
              </div>
              `).join('')}
            </div>
            ` : ''}

            ${result.suggestions && result.suggestions.length > 0 ? `
            <!-- IMPROVEMENT SUGGESTIONS -->
            <div class="card">
              <div class="section-label">Improvement Suggestions</div>
              ${result.suggestions.slice(0, 5).map(s => `
              <div class="suggestion-row">
                <div class="s-bullet"></div>
                <span>${s}</span>
              </div>
              `).join('')}
            </div>
            ` : ''}

          </main>

          <footer>CodeClarity &nbsp;&middot;&nbsp; VS Code Extension &nbsp;&middot;&nbsp; ${result.language_detected} Analysis</footer>

          <style>
            @keyframes spin {
              from { transform: rotate(0deg); }
              to   { transform: rotate(360deg); }
            }
          </style>

          <script>
            var selectedFormat = 'json';
            var analysisResult = ${JSON.stringify(result).replace(/</g, '\\u003c')};

            function openExportModal() {
              document.getElementById('exportModal').classList.add('open');
            }
            function closeExportModal() {
              document.getElementById('exportModal').classList.remove('open');
            }

            function selectFormat(fmt) {
              selectedFormat = fmt;
              ['json','md','html','txt'].forEach(function(f) {
                document.getElementById('fmt-' + f).classList.toggle('selected', f === fmt);
              });
              document.getElementById('export-note').textContent = 'codeclarity_report.' + fmt;
            }

            function getIncluded() {
              return {
                scores:      document.getElementById('inc-scores').checked,
                issues:      document.getElementById('inc-issues').checked,
                comments:    document.getElementById('inc-comments').checked,
                scope:       document.getElementById('inc-scope').checked,
                suggestions: document.getElementById('inc-suggestions').checked
              };
            }

            function buildJSON(inc) {
              var data = { tool: 'CodeClarity', language: analysisResult.language_detected, generated: new Date().toISOString() };
              if (inc.scores) data.scores = {
                overall: analysisResult.overall_score, grade: analysisResult.overall_score >= 80 ? 'Excellent' : analysisResult.overall_score >= 70 ? 'Good' : analysisResult.overall_score >= 60 ? 'Fair' : 'Needs Improvement',
                comment_quality: analysisResult.comment_score, naming_quality: analysisResult.naming_score,
                lexical_consistency: analysisResult.consistency_score
              };
              if (analysisResult.ai_analysis && inc.scores) {
                data.scores.comment_accuracy = analysisResult.ai_analysis.comment_accuracy;
                data.scores.logic_alignment = analysisResult.ai_analysis.logic_alignment;
              }
              if (inc.issues && analysisResult.ai_analysis && analysisResult.ai_analysis.naming_mismatches) data.naming_issues = {
                mismatches: analysisResult.ai_analysis.naming_mismatches,
                non_dictionary_words: analysisResult.naming_issues ? analysisResult.naming_issues.non_dictionary_words : []
              };
              if (inc.comments && analysisResult.comment_analysis) data.comment_checker = {
                overall_quality_pct: analysisResult.comment_analysis.overall_quality, correct: analysisResult.comment_analysis.correct_count, incorrect: analysisResult.comment_analysis.incorrect_count,
                entries: analysisResult.comment_analysis.all_comments.map(c => ({ comment: c.comment, line: c.line, status: c.is_correct ? 'CORRECT' : 'MISMATCH', actual: c.actual_code, reason: c.reason }))
              };
              if (inc.scope && analysisResult.scope_comment_analysis) data.scope_analysis = {
                correct: analysisResult.scope_comment_analysis.correct_count, mismatched: analysisResult.scope_comment_analysis.incorrect_count,
                entries: analysisResult.scope_comment_analysis.scope_mismatches.map(c => ({ comment: c.comment, line: c.comment_line, fn: c.block_name, fn_lines: c.block_start_line + '-' + c.block_end_line, status: c.is_correct ? 'MATCH' : 'MISMATCH', note: c.reason }))
              };
              if (inc.suggestions && analysisResult.suggestions) data.suggestions = analysisResult.suggestions.slice(0, 5);
              return JSON.stringify(data, null, 2);
            }

            function buildMarkdown(inc) {
              var lines = ['# CodeClarity Report', '**Language:** ' + analysisResult.language_detected + '  ', '**Generated:** ' + new Date().toLocaleString(), ''];
              if (inc.scores) {
                lines.push('## Overall Readability Score: ' + analysisResult.overall_score.toFixed(0) + ' / 100');
                lines.push('**Grade:** ' + (analysisResult.overall_score >= 80 ? 'Excellent' : analysisResult.overall_score >= 70 ? 'Good' : analysisResult.overall_score >= 60 ? 'Fair' : 'Needs Improvement'), '');
                lines.push('| Metric | Score |', '|---|---|');
                lines.push('| Comment Quality | ' + analysisResult.comment_score.toFixed(1) + ' |');
                lines.push('| Naming Quality | ' + analysisResult.naming_score.toFixed(1) + ' |');
                lines.push('| Lexical Consistency | ' + analysisResult.consistency_score.toFixed(1) + ' |');
                if (analysisResult.ai_analysis) {
                  lines.push('| Comment Accuracy | ' + analysisResult.ai_analysis.comment_accuracy + ' |');
                  lines.push('| Logic Alignment | ' + analysisResult.ai_analysis.logic_alignment + ' |');
                }
                lines.push('', '');
              }
              if (inc.issues && analysisResult.ai_analysis && analysisResult.ai_analysis.naming_mismatches) {
                lines.push('## Naming Issues', '**Mismatches:** ' + analysisResult.ai_analysis.naming_mismatches.join(', '), '');
                if (analysisResult.naming_issues && analysisResult.naming_issues.non_dictionary_words) {
                  lines.push('**Non-dictionary words:** ' + analysisResult.naming_issues.non_dictionary_words.slice(0, 10).join(', '), '');
                }
                lines.push('', '');
              }
              if (inc.comments && analysisResult.comment_analysis) {
                lines.push('## Comment Checker', 'Overall Quality: ' + analysisResult.comment_analysis.overall_quality + '% | Correct: ' + analysisResult.comment_analysis.correct_count + ' | Incorrect: ' + analysisResult.comment_analysis.incorrect_count, '');
                analysisResult.comment_analysis.all_comments.forEach(function(c) {
                  lines.push('- **"' + c.comment + '"** (ln ' + c.line + ') — ' + (c.is_correct ? '✅ CORRECT' : '⚠ MISMATCH'));
                  lines.push('  - Actual: ' + c.actual_code);
                  lines.push('  - ' + c.reason, '');
                });
              }
              if (inc.scope && analysisResult.scope_comment_analysis) {
                lines.push('## Scope-Aware Analysis', 'Correct: ' + analysisResult.scope_comment_analysis.correct_count + ' | Mismatched: ' + analysisResult.scope_comment_analysis.incorrect_count, '');
                analysisResult.scope_comment_analysis.scope_mismatches.forEach(function(c) {
                  lines.push('- **"' + c.comment + '"** (ln ' + c.comment_line + ') — ' + (c.is_correct ? '✅ MATCH' : '⚠ MISMATCH'));
                  lines.push('  - fn: ' + c.block_name + ' (lines ' + c.block_start_line + '–' + c.block_end_line + ')');
                  lines.push('  - ' + c.reason, '');
                });
              }
              if (inc.suggestions && analysisResult.suggestions) {
                lines.push('## Improvement Suggestions');
                analysisResult.suggestions.slice(0, 5).forEach(function(s, i) {
                  lines.push((i + 1) + '. ' + s);
                });
              }
              return lines.join('\\n');
            }

            function buildText(inc) {
              return buildMarkdown(inc)
                .replace(/\\*\\*/g, '').replace(new RegExp(String.fromCharCode(96), 'g'), '').replace(/^#+\s/gm, '== ').replace(/\|/g, ' ');
            }

            function buildHTML(inc) {
              var md = buildMarkdown(inc);
              var body = md
                .replace(/^## (.+)$/gm, '<h2>$1</h2>')
                .replace(/^# (.+)$/gm, '<h1>$1</h1>')
                .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
                .replace(new RegExp(String.fromCharCode(96) + '(.+?)' + String.fromCharCode(96), 'g'), '<code>$1</code>')
                .replace(/^- (.+)$/gm, '<li>$1</li>')
                .replace(/^(\\d+)\\. (.+)$/gm, '<li>$1. $2</li>')
                .replace(/\\n/g, '<br>');
              return '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>CodeClarity Report</title>'
                + '<style>body{font-family:monospace;background:#0d1117;color:#e6edf3;padding:32px;max-width:720px;margin:0 auto}'
                + 'h1{color:#58a6ff;border-bottom:1px solid #21262d;padding-bottom:8px}'
                + 'h2{color:#79c0ff;margin-top:24px}code{background:#21262d;padding:2px 6px;border-radius:3px}li{margin:4px 0}</style></head><body>' + body + '</body></html>';
            }

            function doExport() {
              var inc = getIncluded();
              var content, mime;
              if (selectedFormat === 'json')  { content = buildJSON(inc);     mime = 'application/json'; }
              else if (selectedFormat === 'md')   { content = buildMarkdown(inc); mime = 'text/markdown'; }
              else if (selectedFormat === 'html') { content = buildHTML(inc);     mime = 'text/html'; }
              else                                { content = buildText(inc);     mime = 'text/plain'; }

              var blob = new Blob([content], { type: mime });
              var url  = URL.createObjectURL(blob);
              var a    = document.createElement('a');
              a.href = url;
              a.download = 'codeclarity_report.' + selectedFormat;
              a.click();
              URL.revokeObjectURL(url);

              closeExportModal();
              showToast('Report exported as .' + selectedFormat);
            }

            function showToast(msg) {
              var t = document.getElementById('toast');
              document.getElementById('toast-msg').textContent = msg;
              t.classList.add('show');
              setTimeout(function() { t.classList.remove('show'); }, 3000);
            }

            function reanalyze() {
              const vscode = acquireVsCodeApi();
              const btn = document.querySelector('.btn-reanalyze');
              btn.disabled = true;
              btn.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Re-Analyzing...';
              showToast('Re-analysis started...');
              vscode.postMessage({ command: 'reanalyze' });
            }

            // Listen for messages from extension
            window.addEventListener('message', event => {
              const message = event.data;
              if (message.command === 'analysisComplete') {
                const btn = document.querySelector('.btn-reanalyze');
                if (btn) {
                  btn.disabled = false;
                  btn.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Re-Analyze';
                }
              } else if (message.command === 'analysisError') {
                const btn = document.querySelector('.btn-reanalyze');
                if (btn) {
                  btn.disabled = false;
                  btn.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Re-Analyze';
                }
                showToast('Re-analysis failed. Please try again.');
              } else if (message.command === 'showToast') {
                if (message.text) {
                  showToast(message.text);
                }
              }
            });

            document.addEventListener('keydown', function(e) {
              if (e.key === 'Escape') closeExportModal();
            });
          </script>

        </body>
        </html>
    `;

    return htmlContent;
}

function showDashboard(context: vscode.ExtensionContext) {
    if (!lastAnalysisResult) {
        vscode.window.showInformationMessage('Please open or save a supported code file first.');
        return;
    }

    if (!dashboardPanel) {
        dashboardPanel = vscode.window.createWebviewPanel(
            'codeClarity',
            'CodeClarity Dashboard',
            vscode.ViewColumn.One,
            { enableScripts: true, retainContextWhenHidden: true }
        );

        dashboardPanel.onDidDispose(() => {
            dashboardPanel = null;
        }, null, context.subscriptions);

        dashboardPanel.webview.onDidReceiveMessage(async (message) => {
            if (message.command === 'reanalyze') {
                let targetDocument: vscode.TextDocument | null = null;
                const activeDoc = vscode.window.activeTextEditor?.document;

                if (activeDoc && isSupportedLanguage(activeDoc.languageId)) {
                    targetDocument = activeDoc;
                } else if (lastAnalyzedDocumentUri) {
                    try {
                        targetDocument = await vscode.workspace.openTextDocument(lastAnalyzedDocumentUri);
                    } catch {
                        targetDocument = null;
                    }
                }

                if (!targetDocument) {
                    vscode.window.showWarningMessage('CodeClarity: Open or save a supported code file to re-analyze.');
                    return;
                }

                try {
                    if (dashboardPanel) {
                        dashboardPanel.webview.postMessage({ command: 'showToast', text: 'Re-analysis started...' });
                    }
                    await analyzeDocument(targetDocument);
                    if (dashboardPanel && lastAnalysisResult) {
                        dashboardPanel.webview.html = generateDashboardHTML(lastAnalysisResult);
                        setTimeout(() => {
                            if (dashboardPanel) {
                                dashboardPanel.webview.postMessage({ command: 'analysisComplete' });
                                dashboardPanel.webview.postMessage({ command: 'showToast', text: 'Re-analysis complete.' });
                            }
                        }, 500);
                    }
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    if (dashboardPanel) {
                        dashboardPanel.webview.postMessage({ command: 'analysisError', error: errorMessage });
                    }
                    vscode.window.showErrorMessage(`CodeClarity re-analysis failed: ${errorMessage}`);
                }
            }
        }, undefined, context.subscriptions);
    } else {
        dashboardPanel.reveal(vscode.ViewColumn.One, true);
    }

    if (dashboardPanel) {
        dashboardPanel.webview.html = generateDashboardHTML(lastAnalysisResult);
    }
}

export function deactivate() {
    console.log('CodeClarity extension deactivated');
}
