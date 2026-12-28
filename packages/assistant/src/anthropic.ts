/**
 * @adminigloo/assistant/anthropic — the assistant on Claude.
 *
 * Since 0.12.0 the adapter is `@adminigloo/provider/anthropic`, and this entry
 * re-exports it whole (`createAnthropicProvider`, `DEFAULT_ASSISTANT_MODEL`,
 * `withPromptCache`, `toAnthropicMessage`, `classifyAnthropicError`, and the
 * `AnthropicProviderOptions` and `AnthropicStreamingClient` types), so an app
 * importing from here changes nothing. New code can import from the provider
 * package directly. The contract is unchanged: the app constructs the client
 * and owns the key; nothing here reads one.
 */
export * from "@adminigloo/provider/anthropic";
