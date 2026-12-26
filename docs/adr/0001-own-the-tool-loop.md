# Own the tool loop

The agent runs on `@anthropic-ai/sdk` with a tool loop written in this repo, not the SDK's tool runner, the Claude Agent SDK or Managed Agents. The loop has to pause for the renter, reject charges without a valid citation and control prompt caching, and we want that logic visible here. The Agent SDK would bring file and shell tools we don't need, and Managed Agents would move the loop out of this code.
