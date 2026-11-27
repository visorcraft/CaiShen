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
pub use catalog::{
    action_required_scope, all_tools, find_tool, list_tools_json, list_tools_json_for, ActionScope,
    McpToolDef, ToolKind,
};
pub use caishen_core::{
    MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH, MCP_SUPPORTED_PROTOCOL_VERSIONS,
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
    zeroize_secret_json_fields, JsonRpcError, JsonRpcRequest, JsonRpcResponse, ERR_INTERNAL_ERROR,
    ERR_INVALID_PARAMS, ERR_INVALID_REQUEST, ERR_METHOD_NOT_FOUND, ERR_PARSE_ERROR,
    ERR_RESOURCE_NOT_FOUND,
};
pub use resources::{
    all_resource_templates, all_resources, list_resource_templates_json, list_resources_json,
    read_resource, McpResourceDef, McpResourceTemplateDef,
};
pub use server::McpServer;
pub use stdio::{read_bounded_line, serve_stdio, MAX_STDIO_LINE_BYTES};
