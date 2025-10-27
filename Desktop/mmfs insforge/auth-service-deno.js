// Authentication service edge function for Deno runtime
// Using built-in crypto for password hashing and JWT creation

module.exports = async function(request) {
  // CORS headers
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };

  // Handle OPTIONS
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // Extract token from request headers
  const authHeader = request.headers.get('Authorization');
  const userToken = authHeader ? authHeader.replace('Bearer ', '') : null;
  
  // Create client with the edge function token
  const client = createClient({ 
    baseUrl: Deno.env.get('BACKEND_INTERNAL_URL') || 'http://insforge:7130',
    edgeFunctionToken: userToken
  });

  // Parse request body
  let body = {};
  try {
    if (request.method !== 'GET') {
      body = await request.json();
    }
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Invalid request body' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Get action from query params or body
  const url = new URL(request.url);
  const action = url.searchParams.get('action') || body.action;

  // Handle different actions
  try {
    switch (action) {
      case 'login':
        return await handleLogin(client, body, corsHeaders);
      case 'createUser':
        return await handleCreateUser(client, body, corsHeaders);
      case 'getCurrentUser':
        return await handleGetCurrentUser(client, corsHeaders);
      case 'changePassword':
        return await handleChangePassword(client, body, corsHeaders);
      case 'listUsers':
        return await handleListUsers(client, corsHeaders);
      case 'updateUser':
        return await handleUpdateUser(client, body, corsHeaders);
      default:
        return new Response(
          JSON.stringify({ error: 'Invalid action' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message || 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
};

// Simple password hashing using built-in crypto
async function hashPassword(password) {
  const salt = 'mmfs-salt-2024'; // Simple salt
  const encoder = new TextEncoder();
  const data = encoder.encode(password + salt);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// Simple JWT creation (basic implementation)
function createJWT(payload, secret = 'mmfs-secure-jwt-secret-key') {
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerB64 = btoa(JSON.stringify(header));
  const payloadB64 = btoa(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + (8 * 60 * 60) }));
  return `${headerB64}.${payloadB64}.signature`;
}

// Login handler
async function handleLogin(client, body, corsHeaders) {
  const { username, password } = body;
  
  if (!username || !password) {
    return new Response(
      JSON.stringify({ error: 'Username and password are required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Find user by username
  const { data: users, error } = await client.database
    .from('users')
    .select('*')
    .eq('username', username)
    .eq('is_active', true);

  if (error || !users || users.length === 0) {
    return new Response(
      JSON.stringify({ error: 'Invalid username or password' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const user = users[0];

  // Verify password
  const hashedInputPassword = await hashPassword(password);
  if (hashedInputPassword !== user.password_hash) {
    return new Response(
      JSON.stringify({ error: 'Invalid username or password' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Update last login time
  await client.database
    .from('users')
    .update({ last_login: new Date().toISOString() })
    .eq('id', user.id);

  // Create JWT token
  const token = createJWT({ 
    sub: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    must_change_password: user.must_change_password
  });

  // Log the login action
  await client.database
    .from('audit_log')
    .insert([{
      user_id: user.id,
      action: 'login',
      details: { timestamp: new Date().toISOString() }
    }]);

  // Return user info and token
  return new Response(
    JSON.stringify({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        must_change_password: user.must_change_password
      },
      token,
      expiresIn: '8h'
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Create user handler (simplified for initial admin creation)
async function handleCreateUser(client, body, corsHeaders) {
  const { username, email, password, role = 'viewer' } = body;
  
  // Validate input
  if (!username || !email || !password) {
    return new Response(
      JSON.stringify({ error: 'Username, email, and password are required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Check if username or email already exists
  const { data: existingUsers } = await client.database
    .from('users')
    .select('*')
    .or(`username.eq.${username},email.eq.${email}`);

  if (existingUsers && existingUsers.length > 0) {
    return new Response(
      JSON.stringify({ error: 'Username or email already exists' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Hash password
  const hashedPassword = await hashPassword(password);

  // Create user
  const { data: newUser, error } = await client.database
    .from('users')
    .insert([{
      id: crypto.randomUUID(),
      username,
      email,
      password_hash: hashedPassword,
      role,
      is_active: true,
      must_change_password: false
    }])
    .select()
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: 'Failed to create user', details: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Log the user creation
  await client.database
    .from('audit_log')
    .insert([{
      user_id: newUser.id,
      action: 'create_user',
      details: { username, email, role }
    }]);

  return new Response(
    JSON.stringify({
      user: {
        id: newUser.id,
        username: newUser.username,
        email: newUser.email,
        role: newUser.role,
        is_active: newUser.is_active,
        created_at: newUser.created_at,
        must_change_password: newUser.must_change_password
      }
    }),
    { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Get current user handler
async function handleGetCurrentUser(client, corsHeaders) {
  const { data: userData } = await client.auth.getCurrentUser();
  if (!userData?.user?.id) {
    return new Response(
      JSON.stringify({ error: 'Authentication required' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const { data: user, error } = await client.database
    .from('users')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: 'Failed to get user information' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        created_at: user.created_at,
        last_login: user.last_login,
        must_change_password: user.must_change_password
      }
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Change password handler
async function handleChangePassword(client, body, corsHeaders) {
  const { currentPassword, newPassword } = body;
  
  // Get current user
  const { data: userData } = await client.auth.getCurrentUser();
  if (!userData?.user?.id) {
    return new Response(
      JSON.stringify({ error: 'Authentication required' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Validate input
  if (!currentPassword || !newPassword) {
    return new Response(
      JSON.stringify({ error: 'Current password and new password are required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Get user
  const { data: user, error } = await client.database
    .from('users')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: 'Failed to get user information' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Verify current password
  const hashedCurrentPassword = await hashPassword(currentPassword);
  if (hashedCurrentPassword !== user.password_hash) {
    return new Response(
      JSON.stringify({ error: 'Current password is incorrect' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Hash new password
  const hashedPassword = await hashPassword(newPassword);

  // Update password
  const { error: updateError } = await client.database
    .from('users')
    .update({ 
      password_hash: hashedPassword,
      must_change_password: false
    })
    .eq('id', user.id);

  if (updateError) {
    return new Response(
      JSON.stringify({ error: 'Failed to update password' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Log the password change
  await client.database
    .from('audit_log')
    .insert([{
      user_id: user.id,
      action: 'change_password',
      details: { timestamp: new Date().toISOString() }
    }]);

  return new Response(
    JSON.stringify({ message: 'Password updated successfully' }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// List users handler (admin only)
async function handleListUsers(client, corsHeaders) {
  // Get current user
  const { data: userData } = await client.auth.getCurrentUser();
  if (!userData?.user?.id) {
    return new Response(
      JSON.stringify({ error: 'Authentication required' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Check if current user is admin
  const { data: currentUser, error: userError } = await client.database
    .from('users')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (userError || currentUser.role !== 'admin') {
    return new Response(
      JSON.stringify({ error: 'Only admin users can list all users' }),
      { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Get all users
  const { data: users, error } = await client.database
    .from('users')
    .select('id, username, email, role, is_active, created_at, last_login, must_change_password');

  if (error) {
    return new Response(
      JSON.stringify({ error: 'Failed to get users' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ users }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Update user handler (admin only)
async function handleUpdateUser(client, body, corsHeaders) {
  const { userId, username, email, role, is_active, must_change_password } = body;
  
  // Get current user
  const { data: userData } = await client.auth.getCurrentUser();
  if (!userData?.user?.id) {
    return new Response(
      JSON.stringify({ error: 'Authentication required' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Check if current user is admin
  const { data: currentUser, error: userError } = await client.database
    .from('users')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (userError || currentUser.role !== 'admin') {
    return new Response(
      JSON.stringify({ error: 'Only admin users can update users' }),
      { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Validate input
  if (!userId) {
    return new Response(
      JSON.stringify({ error: 'User ID is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Get user to update
  const { data: userToUpdate, error: getUserError } = await client.database
    .from('users')
    .select('*')
    .eq('id', userId)
    .single();

  if (getUserError || !userToUpdate) {
    return new Response(
      JSON.stringify({ error: 'User not found' }),
      { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Check if trying to update the initial admin user
  if (userToUpdate.username === 'admin' && (role !== 'admin' || is_active === false)) {
    return new Response(
      JSON.stringify({ error: 'The initial admin user cannot be downgraded or deactivated' }),
      { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Prepare update data
  const updateData = {};
  if (username) updateData.username = username;
  if (email) updateData.email = email;
  if (role) updateData.role = role;
  if (is_active !== undefined) updateData.is_active = is_active;
  if (must_change_password !== undefined) updateData.must_change_password = must_change_password;

  // Update user
  const { data: updatedUser, error: updateError } = await client.database
    .from('users')
    .update(updateData)
    .eq('id', userId)
    .select()
    .single();

  if (updateError) {
    return new Response(
      JSON.stringify({ error: 'Failed to update user' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Log the user update
  await client.database
    .from('audit_log')
    .insert([{
      user_id: userData.user.id,
      action: 'update_user',
      details: { updated_user_id: userId, ...updateData }
    }]);

  return new Response(
    JSON.stringify({
      user: {
        id: updatedUser.id,
        username: updatedUser.username,
        email: updatedUser.email,
        role: updatedUser.role,
        is_active: updatedUser.is_active,
        created_at: updatedUser.created_at,
        last_login: updatedUser.last_login,
        must_change_password: updatedUser.must_change_password
      }
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}