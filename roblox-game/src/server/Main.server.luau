local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage.Shared.Config)

Players.PlayerAdded:Connect(function(player)
	print(`[{Config.GameName}] {player.Name} joined`)
end)
