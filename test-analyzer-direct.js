#!/usr/bin/env node

const fs = require('fs');
const { execSync } = require('child_process');
const path = require('path');

const testFile = 'test_poor_naming.js';
const code = fs.readFileSync(testFile, 'utf-8');

const pythonScript = `
import json
import sys
sys.path.insert(0, '.')
from server.analyzer import analyze_code

code = json.loads(sys.stdin.read())
result = analyze_code(code, 'javascript', '${testFile}')
print(json.dumps(result, indent=2))
`;

const input = JSON.stringify(code);
try {
    const result = execSync(`python -c "${pythonScript}"`, {
        input: input,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe']
    });
    console.log(result);
} catch (error) {
    console.error('Error:', error.stderr || error.message);
}
