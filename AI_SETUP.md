# AI-Powered Code Analysis Setup

CodeClarity now includes **AI semantic analysis** to detect if your comments, variable names, and code logic are properly aligned!

## What AI Analysis Does

The AI analyzer checks:

- **Comment Accuracy**: Do your comments describe what the code actually does?
- **Naming Quality**: Do variable/function names match their actual purpose?
- **Logic Alignment**: Does the code logic match the comments and names?
- **Semantic Issues**: Identifies misalignments between documentation and implementation

## Setup (5 minutes)

### Step 1: Get an OpenAI API Key

1. Go to https://platform.openai.com/api/keys
2. Sign up or log in to your OpenAI account
3. Click "Create new secret key"
4. Copy the API key (you'll only see it once!)

### Step 2: Set Environment Variable

**Windows (Command Prompt):**

```bash
setx OPENAI_API_KEY "sk-your-api-key-here"
```

**Windows (PowerShell):**

```powershell
$env:OPENAI_API_KEY="sk-your-api-key-here"
```

**Mac/Linux:**

```bash
export OPENAI_API_KEY="sk-your-api-key-here"
```

### Step 3: Restart VS Code

Close and reopen VS Code for the environment variable to take effect.

### Step 4: Analyze Code

1. Open a supported code file (Python, JavaScript, TypeScript, etc.)
2. The AI analysis will run automatically on save
3. Click the CodeClarity status bar item to see the dashboard
4. View the new "🤖 AI Semantic Analysis" section!

## Cost

- Free tier: ~$5 free credits (usually covers ~1,000-2,000 code analyses)
- Pay-as-you-go: ~$0.001 per analysis
- Usage: Each file analysis = 1 API call

## Troubleshooting

**"AI Analysis" section shows "Enable OpenAI API"?**

- Make sure you set the OPENAI_API_KEY environment variable
- Restart VS Code after setting the variable
- Check that your API key starts with `sk-`

**Getting API errors?**

- Verify your API key is correct
- Check if you have enough credits at https://platform.openai.com/account/billing/overview
- Make sure your account has API access enabled

**Want to disable AI analysis temporarily?**

- Unset the environment variable or set it to empty string

## Advanced: Using Azure OpenAI

To use Azure OpenAI instead of OpenAI:

1. Set these environment variables:

```bash
AZURE_OPENAI_ENDPOINT="https://your-resource.openai.azure.com/"
AZURE_OPENAI_KEY="your-azure-api-key"
OPENAI_API_KEY="your-azure-api-key"  # Still needed as fallback
```

2. Update [server/analyzer.py](server/analyzer.py) line ~540:

```python
client = OpenAI(
    api_key=api_key,
    base_url=os.environ.get('AZURE_OPENAI_ENDPOINT'),
    default_headers={"api-key": api_key}
)
```

## Questions?

- OpenAI docs: https://platform.openai.com/docs
- CodeClarity issues: Check the GitHub repository
