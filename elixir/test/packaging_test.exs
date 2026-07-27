defmodule PathwaysRouter.PackagingTest do
  use ExUnit.Case, async: true

  test "Mix.Project.config() has no :mod key in application" do
    config = Mix.Project.config()
    app_config = config[:application] || []

    refute Keyword.has_key?(app_config, :mod)
  end

  test "elixirc_paths(:test) includes test/support" do
    paths = Mix.Project.config()[:elixirc_paths]

    assert is_function(paths, 1) or is_list(paths)

    resolved =
      case paths do
        fun when is_function(fun, 1) -> fun.(:test)
        list when is_list(list) -> list
      end

    assert "test/support" in resolved
  end
end
