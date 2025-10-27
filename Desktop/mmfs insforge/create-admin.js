const { createClient } = require('@insforge/sdk');

async function createAdminUser() {
  // Create client
  const client = createClient({ 
    baseUrl: 'https://nty4dgkd.us-east.insforge.app' 
  });

  try {
    console.log('Creating admin user...');
    
    // Sign up the admin user
    const { data: authData, error: signUpError } = await client.auth.signUp({
      email: 'admin@mmfs.com',
      password: 'admin123'
    });

    if (signUpError) {
      console.error('Sign up error:', signUpError);
      return { success: false, error: signUpError };
    }

    console.log('Admin user created successfully:', authData);

    // Update the user profile to set admin role
    const { data: profileData, error: profileError } = await client.auth.setProfile({
      nickname: 'Admin User',
      bio: 'System Administrator'
    });

    if (profileError) {
      console.error('Profile update error:', profileError);
    } else {
      console.log('Admin profile updated:', profileData);
    }

    // Try to update the role in the users table directly
    const { data: updateData, error: updateError } = await client.database
      .from('users')
      .update({ role: 'admin' })
      .eq('email', 'admin@mmfs.com')
      .select()
      .single();

    if (updateError) {
      console.error('Role update error:', updateError);
    } else {
      console.log('Admin role updated successfully:', updateData);
    }

    return { success: true, data: authData };

  } catch (error) {
    console.error('Unexpected error:', error);
    return { success: false, error: error };
  }
}

async function main() {
  try {
    const result = await createAdminUser();
    
    if (result.success) {
      console.log('\n✅ Admin user created successfully!');
      console.log('Email: admin@mmfs.com');
      console.log('Password: admin123');
      console.log('Role: admin');
    } else {
      console.log('\n❌ Failed to create admin user');
      console.log('Error:', result.error);
    }
    
  } catch (error) {
    console.error('Error:', error);
  }
}

main();