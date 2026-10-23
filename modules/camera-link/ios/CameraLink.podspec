Pod::Spec.new do |s|
  s.name           = 'CameraLink'
  s.version        = '1.0.0'
  s.summary        = 'Sony camera link: SSH tunnel (libssh2) and PTP/IP transport'
  s.description    = 'Sony camera link: SSH tunnel (libssh2) and PTP/IP transport'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '18.0'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # libssh2 + mbedTLS, built by ../scripts/build-libssh2.sh
  s.vendored_frameworks = 'Vendor/libssh2.xcframework'
  s.frameworks = 'CryptoKit'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "*.{h,m,mm,swift,hpp,cpp}"
end
