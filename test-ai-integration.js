#!/usr/bin/env node

/**
 * Test script to verify AI semantic analysis integration
 * Tests the Python analyzer with AI enabled
 */

const { spawn } = require('child_process');
const path = require('path');

// Sample JavaScript with intentionally mismatched comments/names
const testCode = `
// Calculate the total
function getUserName(data) {
    return data.map(x => x.value);  // Returns array of values
}

// Process data
var result = [1, 2, 3, 4].reduce((sum, x) => sum * x, 1);

// Important loop
for (let i = 0; i < 10; i++) {
    console.log("Processing item");  // Doesn't log the item
}
`;

console.log('🤖 Testing AI Semantic Analysis Integration\n');
console.log('Sample Code:');
console.log('─'.repeat(50));
console.log(testCode);
console.log('─'.repeat(50));
console.log('\n⏳ Running analyzer with AI semantic analysis...\n');

const analyzerPath = path.join(__dirname, 'server', 'analyzer.py');
const pythonProcess = spawn('python', [analyzerPath], {
    stdio: ['pipe', 'pipe', 'pipe']
});

let output = '';
let errorOutput = '';

pythonProcess.stdout.on('data', (data) => {
    output += data.toString();
});

pythonProcess.stderr.on('data', (data) => {
    errorOutput += data.toString();
});

pythonProcess.on('close', (code) => {
    if (code !== 0) {
        console.error('❌ Analysis failed:');
        console.error(errorOutput);
        return;
    }

    try {
        const result = JSON.parse(output);

        console.log('✅ Traditional Analysis Results:');
        console.log('─'.repeat(50));
        console.log(`Overall Score: ${result.overall_score}/100`);
        console.log(`Comment Score: ${result.comment_score}/100`);
        console.log(`Naming Score: ${result.naming_score}/100`);
        console.log(`Consistency Score: ${result.consistency_score}/100`);
        console.log(`Language: ${result.language_detected}`);

        if (result.ai_analysis) {
            console.log('\n🤖 AI Semantic Analysis Results:');
            console.log('─'.repeat(50));
            console.log(`Comment Accuracy: ${result.ai_analysis.comment_accuracy}/100`);
            console.log(`Naming Quality (AI): ${result.ai_analysis.naming_quality}/100`);
            console.log(`Logic Alignment: ${result.ai_analysis.logic_alignment}/100`);

            if (result.ai_analysis.naming_mismatches && result.ai_analysis.naming_mismatches.length > 0) {
                console.log('\n❌ Naming Mismatches (Name ≠ Logic):');
                result.ai_analysis.naming_mismatches.forEach(name => {
                    console.log(`  🚫 ${name} - This name doesn't match the actual code logic`);
                });
            }

            if (result.ai_analysis.semantic_issues && result.ai_analysis.semantic_issues.length > 0) {
                console.log('\n⚠️  Semantic Issues:');
                result.ai_analysis.semantic_issues.forEach(issue => {
                    console.log(`  • ${issue}`);
                });
            }

            console.log('\n✅ AI Analysis enabled and working!');
            console.log('📝 To enable AI analysis in the extension:');
            console.log('   1. Get API key from https://platform.openai.com/api/keys');
            console.log('   2. Set OPENAI_API_KEY environment variable');
            console.log('   3. Restart VS Code');
            console.log('\n📖 See AI_SETUP.md for detailed instructions');
        } else {
            console.log('\n⚠️  AI Analysis not enabled');
            console.log('To enable: Set OPENAI_API_KEY environment variable');
            console.log('See AI_SETUP.md for instructions');
        }

        if (result.suggestions && result.suggestions.length > 0) {
            console.log('\n💡 Suggestions:');
            result.suggestions.slice(0, 3).forEach(s => {
                console.log(`  • ${s}`);
            });
        }

    } catch (e) {
        console.error('❌ Failed to parse analyzer output:', e.message);
        console.error('Output:', output);
    }
});

// Send input to analyzer
const inputData = JSON.stringify({
    code: testCode,
    language: 'javascript'
});

pythonProcess.stdin.write(inputData);
pythonProcess.stdin.end();
