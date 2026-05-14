// Simple test for JavaScript
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// Read test.js
const testCode = fs.readFileSync('./test.js', 'utf-8');

console.log('Testing CodeClarity extension on JavaScript...\n');
console.log('Test file content:');
console.log(testCode);
console.log('\n' + '='.repeat(60) + '\n');

// Run analyzer
const analyzerPath = path.join(__dirname, 'server', 'analyzer.py');
const input = JSON.stringify({
    code: testCode,
    language: 'javascript',
    filename: 'test.js'
});

const proc = cp.spawn('python', [analyzerPath], {
    stdio: ['pipe', 'pipe', 'pipe']
});

let stdout = '';
let stderr = '';

proc.stdout.on('data', (data) => {
    stdout += data.toString();
});

proc.stderr.on('data', (data) => {
    stderr += data.toString();
});

proc.on('close', (code) => {
    if (stderr) {
        console.log('STDERR:', stderr);
    }
    
    if (stdout) {
        try {
            const result = JSON.parse(stdout);
            console.log('✅ Analysis Result:');
            console.log(JSON.stringify(result, null, 2));
        } catch (e) {
            console.log('Raw output:', stdout);
        }
    }
});

proc.stdin.write(input);
proc.stdin.end();
