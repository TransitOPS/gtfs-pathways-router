defmodule PathwaysRouter.Graph.Builder do
  @moduledoc false

  alias PathwaysRouter.Diagnostic
  alias PathwaysRouter.Feed
  alias PathwaysRouter.Feed.Level
  alias PathwaysRouter.Geometry
  alias PathwaysRouter.Graph
  alias PathwaysRouter.Graph.Edge

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Graph.Vertex

  @location_type_to_kind %{
    0 => :stop,
    1 => :stop,
    2 => :entrance,
    3 => :pathway_node,
    4 => :boarding_area
  }

  @spec build(Feed.t()) :: {Graph.t(), [Diagnostic.t()]}
  def build(%Feed{} = feed) do
    {vertices, vertex_keys} = build_vertices(feed)
    {pathway_edges, pathway_diags} = build_pathway_edges(feed, vertex_keys)
    {boarding_edges, boarding_diags} = build_boarding_area_edges(feed, vertex_keys)
    {elevator_edges, elevator_vertices, elevator_diags} = build_elevator_edges(feed, vertex_keys)

    all_vertices = Map.merge(vertices, elevator_vertices)

    sort_bytes =
      Map.new(all_vertices, fn {vertex, _value} -> {vertex, Vertex.sort_bytes(vertex)} end)

    all_edges = pathway_edges ++ boarding_edges ++ elevator_edges

    {out_edges, in_edges} = build_adjacency(all_edges)

    graph = %Graph{
      vertices: all_vertices,
      sort_bytes: sort_bytes,
      out_edges: out_edges,
      in_edges: in_edges
    }

    {graph, pathway_diags ++ boarding_diags ++ elevator_diags}
  end

  defp build_vertices(feed) do
    feed.stops
    |> Enum.filter(fn {_id, stop} -> stop.lat != nil and stop.lon != nil end)
    |> Enum.reduce({%{}, MapSet.new()}, fn {id, stop}, {verts, keys} ->
      kind = Map.fetch!(@location_type_to_kind, stop.location_type)
      key = Vertex.element_key(kind, id)
      {Map.put(verts, key, key), MapSet.put(keys, key)}
    end)
  end

  defp build_pathway_edges(feed, vertex_keys) do
    Enum.reduce(feed.pathways, {[], []}, fn pw, {edges, diags} ->
      if pw.mode == :elevator do
        {edges, diags}
      else
        build_ordinary_pathway(pw, feed, vertex_keys, edges, diags)
      end
    end)
  end

  defp build_ordinary_pathway(pw, feed, vertex_keys, edges, diags) do
    from_key = vertex_key_for_stop(feed, pw.from_stop_id)
    to_key = vertex_key_for_stop(feed, pw.to_stop_id)

    if MapSet.member?(vertex_keys, from_key) and MapSet.member?(vertex_keys, to_key) do
      distance = compute_distance(pw, feed, from_key, to_key)
      accessible = pw.mode not in [:stairs, :escalator]

      fwd = %PathwayEdge{
        from: from_key,
        to: to_key,
        traversal_time: pw.traversal_time,
        distance: distance,
        steps: pw.stair_count,
        slope: pw.max_slope,
        angle: compute_angle(feed, from_key, to_key),
        wheelchair_accessible: accessible,
        signposted_as: pw.signposted_as,
        pathway_id: pw.pathway_id
      }

      new_edges =
        if pw.bidirectional? do
          rev = %PathwayEdge{
            from: to_key,
            to: from_key,
            traversal_time: pw.traversal_time,
            distance: distance,
            steps: -pw.stair_count,
            slope: -pw.max_slope,
            angle: compute_angle(feed, to_key, from_key),
            wheelchair_accessible: accessible,
            signposted_as: pw.reversed_signposted_as,
            pathway_id: pw.pathway_id
          }

          [fwd, rev]
        else
          [fwd]
        end

      {edges ++ new_edges, diags}
    else
      diag = Diagnostic.new(:warning, :missing_endpoint, "pathway", pw.pathway_id)
      {edges, diags ++ [diag]}
    end
  end

  defp compute_distance(pw, feed, from_key, to_key) do
    if pw.length > 0 do
      pw.length
    else
      from_stop = stop_for_key(feed, from_key)
      to_stop = stop_for_key(feed, to_key)
      Geometry.distance(from_stop.lat, from_stop.lon, to_stop.lat, to_stop.lon)
    end
  end

  defp compute_angle(feed, from_key, to_key) do
    from_stop = stop_for_key(feed, from_key)
    to_stop = stop_for_key(feed, to_key)

    Geometry.direction_angle(from_stop.lat, from_stop.lon, to_stop.lat, to_stop.lon)
  end

  defp build_boarding_area_edges(feed, vertex_keys) do
    feed.stops
    |> Enum.filter(fn {_id, stop} -> stop.location_type == 4 end)
    |> Enum.reduce({[], []}, fn {id, ba}, {edges, diags} ->
      ba_key = Vertex.element_key(:boarding_area, id)

      if MapSet.member?(vertex_keys, ba_key) do
        connect_boarding_area(id, ba, ba_key, feed, vertex_keys, edges, diags)
      else
        {edges, diags}
      end
    end)
  end

  defp connect_boarding_area(id, ba, ba_key, feed, vertex_keys, edges, diags) do
    parent_key = resolve_parent_key(feed, ba)

    case parent_key do
      nil ->
        diag = Diagnostic.new(:warning, :orphan_boarding_area, "stop", id)
        {edges, diags ++ [diag]}

      pk ->
        if MapSet.member?(vertex_keys, pk) do
          {edges ++ boarding_area_pair(pk, ba_key, id, ba, feed), diags}
        else
          diag = Diagnostic.new(:warning, :orphan_boarding_area, "stop", id)
          {edges, diags ++ [diag]}
        end
    end
  end

  defp boarding_area_pair(pk, ba_key, id, ba, feed) do
    accessible = ba.wheelchair_boarding == :possible

    to_ba = %PathwayEdge{
      from: pk,
      to: ba_key,
      traversal_time: 0,
      distance: 0.0,
      steps: 0,
      slope: 0.0,
      angle: compute_angle(feed, pk, ba_key),
      wheelchair_accessible: accessible,
      signposted_as: nil,
      pathway_id: "boarding_area:" <> id
    }

    from_ba = %PathwayEdge{
      from: ba_key,
      to: pk,
      traversal_time: 0,
      distance: 0.0,
      steps: 0,
      slope: 0.0,
      angle: compute_angle(feed, ba_key, pk),
      wheelchair_accessible: accessible,
      signposted_as: nil,
      pathway_id: "boarding_area:" <> id
    }

    [to_ba, from_ba]
  end

  defp resolve_parent_key(feed, ba) do
    case ba.parent_station do
      nil ->
        nil

      parent_id ->
        case Map.get(feed.stops, parent_id) do
          nil -> nil
          _parent -> vertex_key_for_stop(feed, parent_id)
        end
    end
  end

  defp build_elevator_edges(feed, vertex_keys) do
    feed.pathways
    |> Enum.filter(fn pw -> pw.mode == :elevator end)
    |> Enum.reduce({[], %{}, []}, fn pw, {edges, verts, diags} ->
      from_key = vertex_key_for_stop(feed, pw.from_stop_id)
      to_key = vertex_key_for_stop(feed, pw.to_stop_id)

      if MapSet.member?(vertex_keys, from_key) and MapSet.member?(vertex_keys, to_key) do
        build_elevator_for_pathway(pw, from_key, to_key, feed, edges, verts, diags)
      else
        diag = Diagnostic.new(:warning, :missing_endpoint, "pathway", pw.pathway_id)
        {edges, verts, diags ++ [diag]}
      end
    end)
  end

  defp build_elevator_for_pathway(pw, from_key, to_key, feed, edges, verts, diags) do
    {levels, level_diags} = resolve_levels(feed, pw)

    hop_a = Vertex.elevator_hop_key(from_key, pw.pathway_id)
    hop_b = Vertex.elevator_hop_key(to_key, pw.pathway_id)

    new_verts =
      verts
      |> Map.put(hop_a, hop_a)
      |> Map.put(hop_b, hop_b)

    all_new_edges = elevator_edge_set(pw, from_key, to_key, hop_a, hop_b, levels)

    {edges ++ all_new_edges, new_verts, diags ++ level_diags}
  end

  defp elevator_edge_set(pw, from_key, to_key, hop_a, hop_b, levels) do
    fwd = [
      %ElevatorBoardEdge{from: from_key, to: hop_a},
      %ElevatorHopEdge{
        from: hop_a,
        to: hop_b,
        travel_time: pw.traversal_time,
        levels: levels,
        accessibility: :possible
      },
      %ElevatorAlightEdge{from: hop_b, to: to_key}
    ]

    if pw.bidirectional? do
      rev = [
        %ElevatorBoardEdge{from: to_key, to: hop_b},
        %ElevatorHopEdge{
          from: hop_b,
          to: hop_a,
          travel_time: pw.traversal_time,
          levels: levels,
          accessibility: :possible
        },
        %ElevatorAlightEdge{from: hop_a, to: from_key}
      ]

      fwd ++ rev
    else
      fwd
    end
  end

  defp resolve_levels(feed, pw) do
    from_stop = Map.get(feed.stops, pw.from_stop_id)
    to_stop = Map.get(feed.stops, pw.to_stop_id)

    from_index = resolve_level_index(feed, from_stop)
    to_index = resolve_level_index(feed, to_stop)

    case {from_index, to_index} do
      {nil, _} ->
        diag = Diagnostic.new(:warning, :unresolvable_level, "pathway", pw.pathway_id)
        {1, [diag]}

      {_, nil} ->
        diag = Diagnostic.new(:warning, :unresolvable_level, "pathway", pw.pathway_id)
        {1, [diag]}

      {fi, ti} ->
        # C17/C44: level indices are doubles and `levels` is their raw difference. C80 puts
        # the truncation on the `hopTime × levels` product, which Traversal applies — so
        # rounding `levels` here would truncate twice and lose the fractional span.
        diff = abs(fi - ti)
        levels = if diff > 0, do: diff, else: 1
        {levels, []}
    end
  end

  defp resolve_level_index(feed, stop) do
    case stop.level_id do
      nil ->
        nil

      level_id ->
        case Map.get(feed.levels, level_id) do
          nil -> nil
          %Level{index: index} -> index
        end
    end
  end

  defp build_adjacency(edges) do
    Enum.reduce(edges, {%{}, %{}}, fn edge, {out_acc, in_acc} ->
      from = edge.from
      to = edge.to

      out_acc = Map.update(out_acc, from, [edge], fn existing -> [edge | existing] end)
      in_acc = Map.update(in_acc, to, [edge], fn existing -> [edge | existing] end)

      {out_acc, in_acc}
    end)
    |> then(fn {out, inp} ->
      {sort_adjacency(out), sort_adjacency(inp)}
    end)
  end

  defp sort_adjacency(adj) do
    Map.new(adj, fn {key, edges} ->
      # Edge.sort_bytes/1 contains every edge discriminator, so sort stability
      # and pathway row insertion order are not tie-breakers.
      {key, Enum.sort_by(edges, &Edge.sort_bytes/1)}
    end)
  end

  defp vertex_key_for_stop(feed, stop_id) do
    case Map.get(feed.stops, stop_id) do
      nil -> {:stop, stop_id}
      stop -> Vertex.element_key(Map.fetch!(@location_type_to_kind, stop.location_type), stop_id)
    end
  end

  defp stop_for_key(feed, {_kind, id}), do: Map.get(feed.stops, id)
end
