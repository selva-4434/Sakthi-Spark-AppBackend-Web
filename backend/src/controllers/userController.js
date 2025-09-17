const User = require('../models/User');
const Idea = require('../models/Idea');

const getUsers = async (req, res) => {
  try {
    const { page = 1, limit = 20, department, role, search } = req.query;
    
    console.log(' [DEBUG] getUsers query params:', { page, limit, department, role, search });
    
    const filter = { isActive: true };
    
    // Handle search term
    if (search) {
      const searchRegex = new RegExp(search, 'i');
      filter.$or = [
        { name: searchRegex },
        { email: searchRegex },
        { employeeNumber: searchRegex },
        { department: searchRegex },
        { designation: searchRegex }
      ];
    }
    
    // Department filter
    if (department && department !== 'all') {
      filter.department = { $regex: new RegExp('^' + department + '$', 'i') };
    }
    
    // Role filter
    if (role && role !== 'all') {
      const validRoles = ['employee', 'reviewer', 'admin'];
      const selectedRole = role.toLowerCase();
      
      if (validRoles.includes(selectedRole)) {
        filter.role = selectedRole;
      } else {
        console.warn(`Invalid role filter: ${role}`);
      }
    }
    
    console.log(' [DEBUG] User filter:', JSON.stringify(filter, null, 2));

    // Get total count for pagination
    const total = await User.countDocuments(filter);
    const totalPages = Math.ceil(total / limit);
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get paginated results
    const users = await User.find(filter)
      .select('-__v -password')
      .sort({ name: 1 })
      .skip(skip)
      .limit(parseInt(limit));

    // Get unique departments for filter dropdown
    const departments = await User.distinct('department', { isActive: true });

    res.json({
      success: true,
      data: {
        users,
        departments,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          total,
          limit: parseInt(limit)
        }
      }
    });

  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching users'
    });
  }
};

const createUser = async (req, res) => {
  try {
    const user = new User(req.body);
    await user.save();

    res.status(201).json({
      success: true,
      message: 'User created successfully',
      data: { user: user.profile }
    });

  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Employee number or email already exists'
      });
    }
    
    console.error('Create user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while creating user'
    });
  }
};

const getUserById = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: { user: user.profile }
    });

  } catch (error) {
    console.error('Get user by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching user'
    });
  }
};

const updateUser = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: 'User updated successfully',
      data: { user: user.profile }
    });

  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating user'
    });
  }
};

const deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { isActive: false },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: 'User deactivated successfully'
    });

  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while deleting user'
    });
  }
};

const getLeaderboard = async (req, res) => {
  try {
    const { type = 'individual' } = req.query;

    if (type === 'individual') {
      const leaderboard = await User.aggregate([
        { $match: { isActive: true } },
        {
          $lookup: {
            from: 'ideas',
            localField: '_id',
            foreignField: 'submittedBy',
            as: 'ideas'
          }
        },
        {
          $addFields: {
            creditPoints: {
              $add: [
                { $multiply: [{ $size: '$ideas' }, 10] },
                { $multiply: [{
                    $size: {
                      $filter: { input: '$ideas', cond: { $eq: ['$$this.status', 'approved'] } }
                    }
                  }, 20] 
                },
                { $multiply: [{
                    $size: {
                      $filter: { input: '$ideas', cond: { $eq: ['$$this.status', 'implemented'] } }
                    }
                  }, 30]
                }
              ]
            }
          }
        },
        {
          $project: {
            name: 1,
            employeeNumber: 1,
            department: 1,
            designation: 1,
            creditPoints: 1,
            ideas: { $size: '$ideas' } 
          }
        },
        { $sort: { creditPoints: -1 } },
        { $limit: 50 }
      ]);

      res.json({
        success: true,
        data: { leaderboard }
      });

    } else if (type === 'department') {
      const departmentLeaderboard = await Idea.aggregate([
        {
          $group: {
            _id: '$department',
            totalIdeas: { $sum: 1 },
            approvedIdeas: {
              $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] }
            },
            implementedIdeas: {
              $sum: { $cond: [{ $eq: ['$status', 'implemented'] }, 1, 0] }
            },
            totalSavings: { $sum: '$estimatedSavings' }
          }
        },
        {
          $lookup: {
            from: 'users',
            let: { dept: '$_id' },
            pipeline: [
              { $match: { $expr: { $and: [{ $eq: ['$department', '$$dept'] }, { $eq: ['$isActive', true] }] } } },
              { $count: 'count' }
            ],
            as: 'employeeCount'
          }
        },
        {
          $addFields: {
            employeeCount: { $arrayElemAt: ['$employeeCount.count', 0] },
            avgIdeasPerEmployee: {
              $divide: ['$totalIdeas', { $ifNull: [{ $arrayElemAt: ['$employeeCount.count', 0] }, 1] }]
            },
            totalCreditPoints: {
              $add: [
                { $multiply: ['$totalIdeas', 10] },
                { $multiply: ['$approvedIdeas', 20] },
                { $multiply: ['$implementedIdeas', 30] }
              ]
            }
          }
        },
        { $sort: { totalCreditPoints: -1 } }
      ]);

      res.json({
        success: true,
        data: { leaderboard: departmentLeaderboard }
      });
    }

  } catch (error) {
    console.error('Get leaderboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching leaderboard'
    });
  }
};

const recalculateAllCreditPoints = async (req, res) => {
  try {
    const users = await User.find({});
    let updatedCount = 0;
    
    for (const user of users) {
      const ideas = await Idea.find({ submittedBy: user._id, isActive: { $ne: false } });
      let submitted = ideas.length;
      let approved = ideas.filter(i => i.status === 'approved').length;
      let implemented = ideas.filter(i => i.status === 'implemented').length;
      const creditPoints = (submitted * 10) + (approved * 20) + (implemented * 30);
      
      if (user.creditPoints !== creditPoints) {
        user.creditPoints = creditPoints;
        await user.save();
        updatedCount++;
      }
    }

    res.json({
      success: true,
      message: `Credit points recalculated for ${updatedCount} users`,
      data: { updatedCount }
    });

  } catch (error) {
    console.error('Recalculate credit points error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while recalculating credit points'
    });
  }
};

const recalculateUserCreditPoints = async (req, res) => {
  try {
    const { userId } = req.params;
    
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const ideas = await Idea.find({ submittedBy: userId, isActive: { $ne: false } });
    let submitted = ideas.length;
    let approved = ideas.filter(i => i.status === 'approved').length;
    let implemented = ideas.filter(i => i.status === 'implemented').length;
    const creditPoints = (submitted * 10) + (approved * 20) + (implemented * 30);
    
    const oldPoints = user.creditPoints || 0;
    user.creditPoints = creditPoints;
    await user.save();

    res.json({
      success: true,
      message: `Credit points recalculated for user ${user.name}`,
      data: { 
        user: user.profile,
        oldPoints,
        newPoints: creditPoints,
        difference: creditPoints - oldPoints
      }
    });

  } catch (error) {
    console.error('Recalculate user credit points error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while recalculating user credit points'
    });
  }
};

module.exports = {
  getUsers,
  createUser,
  getUserById,
  updateUser,
  deleteUser,
  getLeaderboard,
  recalculateAllCreditPoints,
  recalculateUserCreditPoints
};