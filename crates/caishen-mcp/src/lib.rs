pub mod backend;
pub mod catalog;
pub mod dispatch;
pub mod permissions;
pub mod prompts;
pub mod protocol;
pub mod resources;
pub mod server;
pub mod stdio;

pub use backend::{McpBackend, McpBackendError, McpCallContext, McpCallResult, RemoteMcpBackend};
pub use caishen_core::{MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH, MCP_SUPPORTED_PROTOCOL_VERSIONS};
pub use catalog::{
    action_required_scope, all_tools, check_tool_call_policy, find_tool,
    is_local_stdio_only_action, list_tools_json, list_tools_json_for,
    list_tools_json_for_transport, tool_in_profile, ActionScope, McpToolDef, ToolKind,
};
pub use permissions::{
    McpPermissions, McpScope, ToolsetProfile, ALL_MCP_SCOPES, CORE_TOOL_COUNT, DAILY_TOOL_COUNT,
    DEFAULT_MCP_SCOPES, OAUTH_DISCOVERY_PATH, OPT_IN_MCP_SCOPES, PROMPT_COUNT, READONLY_TOOL_COUNT,
    RESOURCE_TEMPLATE_COUNT, STATIC_RESOURCE_COUNT,
};
pub use prompts::{
    all_prompts, complete_argument, get_prompt, list_prompts_json, McpPromptArgDef, McpPromptDef,
};
pub use protocol::{
    negotiate_protocol_version, tool_error, tool_ok, tool_ok_with_content,
    zeroize_secret_json_fields, JsonRpcError, JsonRpcRequest, JsonRpcResponse, ZeroizeJsonGuard,
    ERR_INTERNAL_ERROR, ERR_INVALID_PARAMS, ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND,
    ERR_PARSE_ERROR, ERR_RESOURCE_NOT_FOUND,
};
pub use resources::{
    all_resource_templates, all_resources, list_resource_templates_json, list_resources_json,
    read_resource, McpResourceDef, McpResourceTemplateDef, MAX_MCP_ATTACHMENT_RESOURCE_BYTES,
};
pub use server::{McpServer, MAX_JSONRPC_BATCH_SIZE};
pub use stdio::{read_bounded_line, serve_stdio, MAX_STDIO_LINE_BYTES};
